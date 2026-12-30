export type ModmailPlatform = 'discord';

export interface ModmailIdentity {
  id: string;
  name: string;
  staff: 0 | 1;
  createdAt: number;
}

export interface ModmailAccount {
  platform: ModmailPlatform;
  externalId: string;
  identityId: string;
  name: string;
}

export interface ModmailTicket {
  id: string;
  threadId: string;
  openedBy: string;
  openingTimestamp: number;
  lastMessageTimestamp: number;
  closed: 0 | 1;
  closedBy: string | null;
  closedReason: string | null;
}

export interface ModmailParticipant extends ModmailIdentity {
  platform: ModmailPlatform;
}

export interface ModmailMessage {
  id: string;
  ticketId: string;
  identityId: string;
  platform: ModmailPlatform | 'web';
  content: string;
  internal: 0 | 1;
  timestamp: number;
}

export interface ModmailAttachment {
  id: string;
  messageId: string;
  name: string;
  contentType: string | null;
  size: number;
  /** Set when the file wasn't saved to disk because it was too big. Links straight to the source instead. */
  remoteUrl: string | null;
}

/** An attachment saved to disk, before it's linked to a message. */
export interface SavedAttachment extends Omit<ModmailAttachment, 'messageId'> {
  sourceUrl: string | null;
}
