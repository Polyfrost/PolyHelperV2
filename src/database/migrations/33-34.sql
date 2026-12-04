CREATE TABLE modmailIdentities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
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
  PRIMARY KEY (ticketId, identityId)
);
CREATE INDEX modmailParticipantsIdentity ON modmailParticipants (identityId);

CREATE TABLE modmailMessages (
  id TEXT PRIMARY KEY,
  ticketId TEXT NOT NULL,
  identityId TEXT NOT NULL,
  platform TEXT NOT NULL,
  content TEXT NOT NULL,
  timestamp INT NOT NULL,
  polyplusId INT UNIQUE,
  relayed INT NOT NULL DEFAULT 0
);
