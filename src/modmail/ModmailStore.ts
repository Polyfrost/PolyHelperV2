import PolyHelperError from '../private/error.ts';
import type Database from 'better-sqlite3';
import type {
  ModmailAccount,
  ModmailAttachment,
  ModmailIdentity,
  ModmailMessage,
  ModmailParticipant,
  ModmailPlatform,
  ModmailTicket
} from '../types/modmail.ts';

class ModmailStore {
  constructor(private readonly getDb: () => Database.Database) {}

  private get db(): Database.Database {
    return this.getDb();
  }

  getIdentity(id: string): ModmailIdentity | undefined {
    return this.db.prepare<[string], ModmailIdentity>('SELECT * FROM modmailIdentities WHERE id = ?').get(id);
  }

  getAccount(platform: ModmailPlatform, externalId: string): ModmailAccount | undefined {
    return this.db
      .prepare<[string, string], ModmailAccount>('SELECT * FROM modmailAccounts WHERE platform = ? AND externalId = ?')
      .get(platform, externalId);
  }

  getAccounts(identityId: string): ModmailAccount[] {
    return this.db
      .prepare<[string], ModmailAccount>('SELECT * FROM modmailAccounts WHERE identityId = ?')
      .all(identityId);
  }

  /** The identity owning this account, created on first sight. Keeps the account and identity names current. */
  ensureIdentity(platform: ModmailPlatform, externalId: string, name: string): ModmailIdentity {
    const account = this.getAccount(platform, externalId);
    if (account) {
      if (account.name !== name) {
        this.db
          .prepare('UPDATE modmailAccounts SET name = ? WHERE platform = ? AND externalId = ?')
          .run(name, platform, externalId);
      }
      const identity = this.getIdentity(account.identityId);
      if (identity && identity.name !== name) {
        this.db.prepare('UPDATE modmailIdentities SET name = ? WHERE id = ?').run(name, identity.id);
        return { ...identity, name };
      }
      if (identity) return identity;
    }
    const identity: ModmailIdentity = { id: crypto.randomUUID(), name, staff: 0, createdAt: Date.now() };
    this.db.transaction(() => {
      this.db
        .prepare('INSERT INTO modmailIdentities (id, name, staff, createdAt) VALUES (@id, @name, @staff, @createdAt)')
        .run(identity);
      this.db
        .prepare(
          'INSERT INTO modmailAccounts (platform, externalId, identityId, name) VALUES (?, ?, ?, ?) ON CONFLICT (platform, externalId) DO UPDATE SET identityId = excluded.identityId, name = excluded.name'
        )
        .run(platform, externalId, identity.id, name);
    })();
    return identity;
  }

  setAccountChannel(platform: ModmailPlatform, externalId: string, channelId: string) {
    this.db
      .prepare('UPDATE modmailAccounts SET channelId = ? WHERE platform = ? AND externalId = ?')
      .run(channelId, platform, externalId);
  }

  setStaff(identityId: string, staff: boolean) {
    this.db.prepare('UPDATE modmailIdentities SET staff = ? WHERE id = ?').run(staff ? 1 : 0, identityId);
  }

  /**
   * Links an account to an identity, replacing the identity's other account on that platform. If the account already
   * belongs to another identity with no other accounts, that identity is merged into this one, so its tickets and
   * messages move over. Throws if that identity has other accounts, since it is then someone else, or if both
   * identities have an open ticket, since messages could then reach the wrong one. Also throws when replacing an
   * account while the identity has an open ticket routed to that platform, since its replies go to the old account.
   */
  linkAccount(identityId: string, platform: ModmailPlatform, externalId: string, name: string) {
    const existing = this.getAccount(platform, externalId);
    const merging = existing !== undefined && existing.identityId !== identityId;
    if (merging && this.getAccounts(existing.identityId).length > 1) {
      throw new PolyHelperError(`\`${existing.name}\` is already linked to someone else`);
    }
    if (merging && this.countOpenTickets(identityId, existing.identityId) > 1) {
      throw new PolyHelperError(`\`${existing.name}\` and this user both have an open ticket. Close one first`);
    }
    const replaced = this.getAccounts(identityId).find(
      (acc) => acc.platform === platform && acc.externalId !== externalId
    );
    const routed = this.db
      .prepare(
        'SELECT 1 FROM modmailParticipants p JOIN modmailTickets t ON t.id = p.ticketId WHERE p.identityId = ? AND p.platform = ? AND t.closed = 0'
      )
      .get(identityId, platform);
    if (replaced && routed) {
      throw new PolyHelperError(`An open ticket still goes to \`${replaced.name}\` on ${platform}. Close it first`);
    }
    this.db.transaction(() => {
      this.db
        .prepare('DELETE FROM modmailAccounts WHERE identityId = ? AND platform = ? AND externalId != ?')
        .run(identityId, platform, externalId);
      if (merging) this.mergeIdentity(existing.identityId, identityId);
      this.db
        .prepare(
          'INSERT INTO modmailAccounts (platform, externalId, identityId, name) VALUES (?, ?, ?, ?) ON CONFLICT (platform, externalId) DO UPDATE SET identityId = excluded.identityId, name = excluded.name'
        )
        .run(platform, externalId, identityId, name);
    })();
  }

  private mergeIdentity(from: string, into: string) {
    const fromIdentity = this.getIdentity(from);
    this.db.prepare('UPDATE modmailAccounts SET identityId = ? WHERE identityId = ?').run(into, from);
    this.db.prepare('UPDATE modmailMessages SET identityId = ? WHERE identityId = ?').run(into, from);
    this.db.prepare('UPDATE modmailTickets SET openedBy = ? WHERE openedBy = ?').run(into, from);
    this.db.prepare('UPDATE modmailTickets SET closedBy = ? WHERE closedBy = ?').run(into, from);
    this.db
      .prepare(
        'INSERT OR IGNORE INTO modmailParticipants (ticketId, identityId, platform) SELECT ticketId, ?, platform FROM modmailParticipants WHERE identityId = ?'
      )
      .run(into, from);
    this.db.prepare('DELETE FROM modmailParticipants WHERE identityId = ?').run(from);
    if (fromIdentity?.staff) this.setStaff(into, true);
    this.db.prepare('DELETE FROM modmailIdentities WHERE id = ?').run(from);
  }

  getTicket(id: string): ModmailTicket | undefined {
    return this.db.prepare<[string], ModmailTicket>('SELECT * FROM modmailTickets WHERE id = ?').get(id);
  }

  getTicketByThread(threadId: string): ModmailTicket | undefined {
    return this.db.prepare<[string], ModmailTicket>('SELECT * FROM modmailTickets WHERE threadId = ?').get(threadId);
  }

  getOpenTicketFor(identityId: string): ModmailTicket | undefined {
    return this.db
      .prepare<[string], ModmailTicket>(
        'SELECT t.* FROM modmailTickets t JOIN modmailParticipants p ON p.ticketId = t.id WHERE p.identityId = ? AND t.closed = 0 ORDER BY t.lastMessageTimestamp DESC'
      )
      .get(identityId);
  }

  private countOpenTickets(...identityIds: [string, string]): number {
    return (
      this.db
        .prepare<[string, string], { count: number }>(
          'SELECT COUNT(DISTINCT t.id) AS count FROM modmailTickets t JOIN modmailParticipants p ON p.ticketId = t.id WHERE t.closed = 0 AND p.identityId IN (?, ?)'
        )
        .get(...identityIds)?.count ?? 0
    );
  }

  getTickets(closed: boolean, limit: number): ModmailTicket[] {
    return this.db
      .prepare<[number, number], ModmailTicket>(
        'SELECT * FROM modmailTickets WHERE closed = ? ORDER BY lastMessageTimestamp DESC LIMIT ?'
      )
      .all(closed ? 1 : 0, limit);
  }

  insertTicket(threadId: string, openedBy: string, platform: ModmailPlatform): ModmailTicket {
    const now = Date.now();
    const ticket: ModmailTicket = {
      id: crypto.randomUUID(),
      threadId,
      openedBy,
      openingTimestamp: now,
      lastMessageTimestamp: now,
      closed: 0,
      closedBy: null,
      closedReason: null
    };
    this.db.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO modmailTickets (id, threadId, openedBy, openingTimestamp, lastMessageTimestamp, closed) VALUES (@id, @threadId, @openedBy, @openingTimestamp, @lastMessageTimestamp, 0)'
        )
        .run(ticket);
      this.setParticipant(ticket.id, openedBy, platform);
    })();
    return ticket;
  }

  closeTicket(id: string, closedBy: string | null, reason: string) {
    this.db
      .prepare('UPDATE modmailTickets SET closed = 1, closedBy = ?, closedReason = ? WHERE id = ? AND closed = 0')
      .run(closedBy, reason, id);
  }

  getParticipants(ticketId: string): ModmailParticipant[] {
    return this.db
      .prepare<[string], ModmailParticipant>(
        'SELECT i.*, p.platform FROM modmailParticipants p JOIN modmailIdentities i ON i.id = p.identityId WHERE p.ticketId = ?'
      )
      .all(ticketId);
  }

  /** Adds the participant, or switches the platform they get messages on. */
  setParticipant(ticketId: string, identityId: string, platform: ModmailPlatform) {
    this.db
      .prepare(
        'INSERT INTO modmailParticipants (ticketId, identityId, platform) VALUES (?, ?, ?) ON CONFLICT (ticketId, identityId) DO UPDATE SET platform = excluded.platform'
      )
      .run(ticketId, identityId, platform);
  }

  removeParticipant(ticketId: string, identityId: string) {
    this.db.prepare('DELETE FROM modmailParticipants WHERE ticketId = ? AND identityId = ?').run(ticketId, identityId);
  }

  getPolyPlusMessage(polyplusId: number): ModmailMessage | undefined {
    return this.db
      .prepare<[number], ModmailMessage>('SELECT * FROM modmailMessages WHERE polyplusId = ?')
      .get(polyplusId);
  }

  insertMessage(
    data: Omit<ModmailMessage, 'id' | 'timestamp' | 'polyplusId' | 'relayed'> & { polyplusId?: number },
    attachments: Omit<ModmailAttachment, 'messageId'>[]
  ): ModmailMessage {
    if (data.polyplusId !== undefined) {
      const existing = this.getPolyPlusMessage(data.polyplusId);
      if (existing && !existing.relayed && existing.ticketId !== data.ticketId) {
        this.db
          .prepare('UPDATE modmailMessages SET ticketId = ?, relayed = 0 WHERE id = ?')
          .run(data.ticketId, existing.id);
        return { ...existing, ticketId: data.ticketId, relayed: 0 };
      }
      if (existing) return existing;
    }
    const message: ModmailMessage = {
      ...data,
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      polyplusId: data.polyplusId ?? null,
      relayed: 0
    };
    this.db.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO modmailMessages (id, ticketId, identityId, platform, content, internal, timestamp, polyplusId) VALUES (@id, @ticketId, @identityId, @platform, @content, @internal, @timestamp, @polyplusId)'
        )
        .run(message);
      const insert = this.db.prepare(
        'INSERT INTO modmailAttachments (id, messageId, name, contentType, size, remoteUrl) VALUES (@id, @messageId, @name, @contentType, @size, @remoteUrl)'
      );
      for (const attachment of attachments) insert.run({ ...attachment, messageId: message.id });
      if (!message.internal) {
        const updated = this.db
          .prepare('UPDATE modmailTickets SET lastMessageTimestamp = ? WHERE id = ? AND closed = 0')
          .run(message.timestamp, message.ticketId);
        if (updated.changes === 0) throw new PolyHelperError('This ticket is closed');
      }
    })();
    return message;
  }

  markRelayed(id: string) {
    this.db.prepare('UPDATE modmailMessages SET relayed = 1 WHERE id = ?').run(id);
  }

  getMessages(ticketId: string): (ModmailMessage & { authorName: string; staff: 0 | 1 })[] {
    return this.db
      .prepare<[string], ModmailMessage & { authorName: string; staff: 0 | 1 }>(
        'SELECT m.*, COALESCE(i.name, m.identityId) AS authorName, COALESCE(i.staff, 0) AS staff FROM modmailMessages m LEFT JOIN modmailIdentities i ON i.id = m.identityId WHERE m.ticketId = ? ORDER BY m.timestamp'
      )
      .all(ticketId);
  }

  getAttachmentsForTicket(ticketId: string): ModmailAttachment[] {
    return this.db
      .prepare<[string], ModmailAttachment>(
        'SELECT a.* FROM modmailAttachments a JOIN modmailMessages m ON m.id = a.messageId WHERE m.ticketId = ?'
      )
      .all(ticketId);
  }

  getSavedAttachmentBytes(): number {
    return (
      this.db
        .prepare<[], { total: number }>(
          'SELECT COALESCE(SUM(size), 0) AS total FROM modmailAttachments WHERE remoteUrl IS NULL'
        )
        .get()?.total ?? 0
    );
  }

  getAttachment(id: string): (ModmailAttachment & { internal: 0 | 1 }) | undefined {
    return this.db
      .prepare<[string], ModmailAttachment & { internal: 0 | 1 }>(
        'SELECT a.*, m.internal FROM modmailAttachments a JOIN modmailMessages m ON m.id = a.messageId WHERE a.id = ?'
      )
      .get(id);
  }
}

export default ModmailStore;
