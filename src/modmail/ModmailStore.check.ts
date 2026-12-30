import Database from 'better-sqlite3';
import ModmailStore from './ModmailStore.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitMessage } from '../utils/stringUtils.ts';

const db = new Database(':memory:');
db.exec(readFileSync('src/database/migrations/33-34.sql', 'utf8'));
const store = new ModmailStore(() => db);

const user = store.ensureIdentity('discord', '1', 'alice');
assert.equal(store.ensureIdentity('discord', '1', 'alice2').id, user.id);
db.prepare(
  "INSERT INTO modmailTickets (id, threadId, openedBy, openingTimestamp, lastMessageTimestamp) VALUES ('ticket-1', 'thread-1', ?, 0, 0)"
).run(user.id);
store.setParticipant('ticket-1', user.id, 'discord');
const ticket = store.getTicketByThread('thread-1')!;
const message = { ticketId: ticket.id, identityId: user.id, platform: 'discord', content: 'hi', internal: 0 } as const;
store.insertMessage(message, [{ id: 'f1', name: 'latest.log', contentType: 'text/plain', size: 3, remoteUrl: null }]);
assert.equal(store.getParticipants(ticket.id)[0]?.id, user.id);
assert.equal(store.getMessages(ticket.id)[0]?.authorName, 'alice2');
assert.equal(store.getAttachmentsForTicket(ticket.id).length, 1);
assert.equal(store.getAttachment('f1')?.internal, 0);
assert.equal(store.getOpenTicketFor(user.id)?.id, ticket.id);

store.closeTicket(ticket.id, user.id, 'done');
assert.equal(store.getOpenTicketFor(user.id), undefined);
assert.throws(() => store.insertMessage({ ...message, content: 'late' }, []), /closed/);
store.insertMessage({ ...message, content: '// note', internal: 1 }, []);
assert.equal(store.getSavedAttachmentBytes(), 3);
assert.equal(store.getTickets(true, 10).length, 1);

assert.deepEqual(splitMessage('a'.repeat(5), 2), ['aa', 'aa', 'a']);
assert.deepEqual(splitMessage('ab\ncd', 4), ['ab', 'cd']);
assert.deepEqual(splitMessage('', 10), ['']);
assert.deepEqual(splitMessage('a😀b', 2), ['a', '😀', 'b']);
console.log('modmail store ok');
