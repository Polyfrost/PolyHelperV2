export const ModmailPlatforms = ['discord', 'minecraft'] as const;
export type ModmailPlatform = (typeof ModmailPlatforms)[number];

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
  /** Where to reach this account when it isn't a plain DM: the PolyPlus support group id for minecraft. */
  channelId: string | null;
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
  /** Source PolyPlus support message, so a retried poll doesn't record it twice. */
  polyplusId: number | null;
  relayed: 0 | 1;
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

export interface PolyPlusSupportMessage {
  id: number;
  group_id: number;
  sender_uuid: string;
  sender_username: string | null;
  content: string;
  sent_at: string;
}
