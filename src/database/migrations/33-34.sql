CREATE TABLE modmailIdentities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  staff INT NOT NULL DEFAULT 0,
  createdAt INT NOT NULL
);

CREATE TABLE modmailAccounts (
  platform TEXT NOT NULL,
  externalId TEXT NOT NULL,
  identityId TEXT NOT NULL,
  name TEXT NOT NULL,
  channelId TEXT,
  PRIMARY KEY (platform, externalId)
);
CREATE UNIQUE INDEX modmailAccountsIdentity ON modmailAccounts (identityId, platform);

CREATE TABLE modmailTickets (
  id TEXT PRIMARY KEY,
  threadId TEXT NOT NULL UNIQUE,
  openedBy TEXT NOT NULL,
  openingTimestamp INT NOT NULL,
  lastMessageTimestamp INT NOT NULL,
  closed INT NOT NULL DEFAULT 0,
  closedBy TEXT,
  closedReason TEXT
);

CREATE TABLE modmailParticipants (
  ticketId TEXT NOT NULL,
  identityId TEXT NOT NULL,
  platform TEXT NOT NULL,
  PRIMARY KEY (ticketId, identityId)
);
CREATE INDEX modmailParticipantsIdentity ON modmailParticipants (identityId);

CREATE TABLE modmailMessages (
  id TEXT PRIMARY KEY,
  ticketId TEXT NOT NULL,
  identityId TEXT NOT NULL,
  platform TEXT NOT NULL,
  content TEXT NOT NULL,
  internal INT NOT NULL DEFAULT 0,
  timestamp INT NOT NULL,
  polyplusId INT UNIQUE,
  relayed INT NOT NULL DEFAULT 0
);
CREATE INDEX modmailMessagesTicket ON modmailMessages (ticketId, timestamp);

CREATE TABLE modmailAttachments (
  id TEXT PRIMARY KEY,
  messageId TEXT NOT NULL,
  name TEXT NOT NULL,
  contentType TEXT,
  size INT NOT NULL,
  remoteUrl TEXT
);
CREATE INDEX modmailAttachmentsMessage ON modmailAttachments (messageId);
