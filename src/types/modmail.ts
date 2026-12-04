export type ModmailPlatform = 'discord' | 'minecraft';

export interface ModmailIdentity {
  id: string;
  name: string;
  createdAt: number;
}

export interface ModmailAccount {
  platform: ModmailPlatform;
  externalId: string;
  identityId: string;
  name: string;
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

export interface ModmailMessage {
  id: string;
  ticketId: string;
  identityId: string;
  platform: ModmailPlatform;
  content: string;
  timestamp: number;
  /** Source PolyPlus support message, so a retried poll doesn't record it twice. */
  polyplusId: number | null;
  relayed: 0 | 1;
}

export interface PolyPlusSupportMessage {
  id: number;
  group_id: number;
  sender_uuid: string;
  sender_username: string | null;
  sender_discord_id: string | null;
  content: string;
  sent_at: string;
}
