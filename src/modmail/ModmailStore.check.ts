import Database from 'better-sqlite3';
import ModmailStore from './ModmailStore.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toDashedUuid } from '../utils/stringUtils.ts';

const db = new Database(':memory:');
db.exec(readFileSync('src/database/migrations/33-34.sql', 'utf8'));
const store = new ModmailStore(() => db);
const messages = (ticketId: string) =>
  db
    .prepare<[string], { identityId: string }>('SELECT identityId FROM modmailMessages WHERE ticketId = ?')
    .all(ticketId);

const user = store.ensureIdentity('discord', '1', 'alice');
assert.equal(store.ensureIdentity('discord', '1', 'alice2').id, user.id);
const mcOnly = store.ensureIdentity('minecraft', 'uuid-a', 'AliceMC');
const ticket = store.insertTicket('thread-1', mcOnly.id);
store.insertMessage({ ticketId: ticket.id, identityId: mcOnly.id, platform: 'minecraft', content: 'hi' });
const polyplusMessage = { ticketId: ticket.id, identityId: mcOnly.id, platform: 'minecraft', content: 'pp' } as const;
const first = store.insertMessage({ ...polyplusMessage, polyplusId: 7 });
assert.equal(store.insertMessage({ ...polyplusMessage, polyplusId: 7 }).id, first.id);
assert.equal(store.insertMessage({ ...polyplusMessage, polyplusId: 7 }).relayed, 0);
store.markRelayed(first.id);
assert.equal(store.insertMessage({ ...polyplusMessage, polyplusId: 7 }).relayed, 1);
assert.equal(messages(ticket.id).length, 2);

store.setAccountChannel('minecraft', 'uuid-a', '42');
store.linkAccount(user.id, 'minecraft', 'uuid-a', 'AliceMC');
assert.equal(store.getAccount('minecraft', 'uuid-a')?.channelId, '42');
assert.equal(store.getIdentity(mcOnly.id), undefined);
assert.deepEqual(
  store
    .getAccounts(user.id)
    .map((a) => a.platform)
    .sort(),
  ['discord', 'minecraft']
);
const participants = store.getParticipants(ticket.id);
assert.equal(participants.length, 1);
assert.equal(participants[0]?.id, user.id);
assert.equal(store.getTicket(ticket.id)?.openedBy, user.id);
assert.ok(messages(ticket.id).every((message) => message.identityId === user.id));
assert.equal(store.getOpenTicketFor(user.id)?.id, ticket.id);

const bob = store.ensureIdentity('discord', '2', 'bob');
assert.throws(() => store.linkAccount(bob.id, 'minecraft', 'uuid-a', 'AliceMC'), /already linked/);
assert.equal(store.getAccount('minecraft', 'uuid-a')?.identityId, user.id);

const dave = store.ensureIdentity('discord', '3', 'dave');
store.linkAccount(dave.id, 'minecraft', 'uuid-e', 'DaveMC');
const daveTicket = store.insertTicket('thread-3', dave.id);
assert.throws(() => store.linkAccount(dave.id, 'minecraft', 'uuid-f', 'DaveAlt'), /open ticket still goes to/);
assert.equal(store.getAccount('minecraft', 'uuid-e')?.identityId, dave.id);
store.closeTicket(daveTicket.id, dave.id, 'done');
store.linkAccount(dave.id, 'minecraft', 'uuid-f', 'DaveAlt');

assert.throws(() => store.linkAccount(user.id, 'minecraft', 'uuid-b', 'AliceAlt'), /open ticket still goes to/);

const carol = store.ensureIdentity('minecraft', 'uuid-d', 'CarolMC');
store.insertTicket('thread-2', carol.id);
assert.throws(() => store.linkAccount(user.id, 'minecraft', 'uuid-d', 'CarolMC'), /both have an open ticket/);
assert.equal(store.getAccount('minecraft', 'uuid-d')?.identityId, carol.id);

store.closeTicket(ticket.id, user.id, 'done');
assert.equal(store.getOpenTicketFor(user.id), undefined);
assert.throws(() => store.insertMessage({ ...polyplusMessage, content: 'late' }), /closed/);
assert.equal(messages(ticket.id).length, 2);

store.linkAccount(user.id, 'minecraft', 'uuid-b', 'AliceAlt');
assert.deepEqual(
  store.getAccounts(user.id).map((a) => a.externalId),
  ['1', 'uuid-b']
);
assert.equal(store.getAccount('minecraft', 'uuid-a'), undefined);
assert.throws(() =>
  db.prepare("INSERT INTO modmailAccounts VALUES ('minecraft', 'uuid-c', ?, 'x', NULL)").run(user.id)
);

const erin = store.ensureIdentity('minecraft', 'uuid-z', 'ErinMC');
const deletedThread = store.insertTicket('thread-5', erin.id);
const erinMessage = { ticketId: deletedThread.id, identityId: erin.id, platform: 'minecraft', content: 'x' } as const;
const saved = store.insertMessage({ ...erinMessage, polyplusId: 9 });
store.closeTicket(deletedThread.id, null, 'Staff thread was deleted');
const reopened = store.insertTicket('thread-6', erin.id);
const moved = store.insertMessage({ ...erinMessage, ticketId: reopened.id, polyplusId: 9 });
assert.equal(moved.id, saved.id);
assert.equal(moved.relayed, 0);
assert.equal(messages(reopened.id).length, 1);
assert.equal(messages(deletedThread.id).length, 0);
store.markRelayed(moved.id);
store.closeTicket(reopened.id, null, 'done');
const third = store.insertTicket('thread-7', erin.id);
const replayed = store.insertMessage({ ...erinMessage, ticketId: third.id, polyplusId: 9 });
assert.equal(replayed.ticketId, reopened.id);
assert.equal(replayed.relayed, 1);
assert.equal(store.getPolyPlusMessage(9)?.ticketId, reopened.id);

assert.equal(toDashedUuid('0123456789abcdef0123456789abcdef'), '01234567-89ab-cdef-0123-456789abcdef');
console.log('modmail store ok');
