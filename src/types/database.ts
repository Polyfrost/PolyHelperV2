import zod from 'zod';

export interface DatabaseMigrationFile {
  start: number;
  end: number;
  path: string;
}

export interface MetadataEntry<K extends string> {
  key: K;
  value: string;
}

export interface DatabaseSearchFilters<Sort extends string = 'LastUpdated'> {
  limit?: number;
  sort?: Sort | 'LastUpdated' | 'None';
  sortDirection?: 'ASC' | 'DESC';
}

export const BaseDatabaseItem = zod.object({ id: zod.string(), lastUpdated: zod.int().positive() });
export type BaseDatabaseItem = zod.infer<typeof BaseDatabaseItem>;

export const DatabaseBoolean = zod
  .union([zod.literal(0), zod.literal(1)])
  .meta({ description: "Boolean type isn't support by sql so we need to use 0 1 as a boolean" });

export const DatabasePanel = BaseDatabaseItem.extend({
  name: zod.string(),
  title: zod.string(),
  description: zod.string(),
  buttonLabel: zod.string(),
  buttonEmoji: zod.string().nullable(),
  buttonStyle: zod.union([zod.literal(1), zod.literal(2), zod.literal(3), zod.literal(4)]),
  openingMessage: zod.string(),
  openingMessageContent: zod.string(),
  openingMessageTitle: zod.string(),
  maxOpenTickets: zod.int().positive(),
  pinnedTicketPrefix: zod.string(),
  closedTicketPrefix: zod.string(),
  defaultTicketName: zod.string(),
  pingSupportTeamOnOpen: DatabaseBoolean,
  supportTeamId: zod.string().nullable(),
  panelGroupId: zod.string().nullable(),
  requiredOpeningRoleId: zod.string().nullable(),
  shouldLogTicketOpening: DatabaseBoolean,
  shouldDoInactivityPings: DatabaseBoolean,
  enabled: DatabaseBoolean
});
export type DatabasePanel = zod.infer<typeof DatabasePanel>;
export type DatabasePanelWithGroup = Omit<DatabasePanel, 'panelGroupId'> & {
  panelGroupId: NonNullable<DatabasePanel['panelGroupId']>;
};

export interface PanelSearchFilters extends DatabaseSearchFilters {
  enabled?: boolean;
  supportTeamId?: DatabasePanel['supportTeamId'];
  panelGroupId?: DatabasePanel['panelGroupId'];
}

export const DatabaseTicket = BaseDatabaseItem.extend({
  panelId: zod.string(),
  threadId: zod.string(),
  owner: zod.string(),
  pinMessageId: zod.string().nullable(),
  startingMessageId: zod.string(),
  openingTimestamp: zod.int().positive(),
  lastMessageTimestamp: zod.int().positive().nullable(),
  inactivityNoticeId: zod.string().nullable(),
  inactivitySilenced: DatabaseBoolean,
  name: zod.string(),
  taggedProjectId: zod.string().nullable(),
  closedBy: zod.string().nullable(),
  closedReason: zod.string().nullable(),
  ticketLogsMesageId: zod.string().nullable(),
  hasMessageFromOwner: DatabaseBoolean,
  hasMessageFromSupport: DatabaseBoolean,
  closed: DatabaseBoolean
});
export type DatabaseTicket = zod.infer<typeof DatabaseTicket>;
export type RequiredDatabaseTicketFields =
  'id' | 'name' | 'panelId' | 'threadId' | 'owner' | 'startingMessageId' | 'ticketLogsMesageId';

export interface TicketSearchFilters extends DatabaseSearchFilters<'OpeningTimestamp' | 'LastMessageTimestamp'> {
  panelId?: DatabaseTicket['panelId'];
  owner?: DatabaseTicket['owner'];
  pinned?: boolean;
  inactivitySilenced?: boolean;
  hasMessageFromOwner?: boolean;
  hasMessageFromSupport?: boolean;
  closed?: boolean;
  hasAutoClose?: boolean;
  taggedProjectId?: Exclude<DatabaseTicket['taggedProjectId'], null>;
  closedBy?: Exclude<DatabaseTicket['closedBy'], null>;
}

export const DatabaseCloseRequest = BaseDatabaseItem.extend({
  ticketId: zod.string(),
  messageId: zod.string(),
  reason: zod.string(),
  closer: zod.string(),
  autoClose: zod.int().positive().nullable()
});
export type DatabaseCloseRequest = zod.infer<typeof DatabaseCloseRequest>;

export interface CloseRequestSearchFilters extends DatabaseSearchFilters<'AutoClose'> {
  closer?: DatabaseCloseRequest['closer'];
  hasAutoClose?: boolean;
}

export const DatabaseSupportTeam = BaseDatabaseItem.extend({
  name: zod.string(),
  supportRole: zod.string(),
  newTicketPingRole: zod.string(),
  inactivityTicketPingRole: zod.string(),
  additionalRoles: zod.string().nullable()
});
export type DatabaseSupportTeam = zod.infer<typeof DatabaseSupportTeam>;

export interface SupportTeamSearchFilters extends DatabaseSearchFilters {
  supportRole?: DatabaseSupportTeam['supportRole'];
  newTicketPingRole?: DatabaseSupportTeam['newTicketPingRole'];
  inactivityTicketPingRole?: DatabaseSupportTeam['inactivityTicketPingRole'];
}

export const DatabaseTicketBlacklistUser = BaseDatabaseItem.extend({
  user: zod.string(),
  reason: zod.string(),
  addedBy: zod.string(),
  active: DatabaseBoolean,
  removedReason: zod.string().nullable(),
  removedBy: zod.string().nullable(),
  logMessageId: zod.string().nullable()
});
export type DatabaseTicketBlacklistUser = zod.infer<typeof DatabaseTicketBlacklistUser>;
export type RequiredDatabaseTicketBlacklistUserFields = 'user' | 'reason' | 'addedBy';
export interface TicketBlacklistUserSearchFilters extends DatabaseSearchFilters {
  active?: boolean;
  reason?: DatabaseTicketBlacklistUser['reason'];
  addedBy?: DatabaseTicketBlacklistUser['addedBy'];
  removedBy?: Exclude<DatabaseTicketBlacklistUser['removedBy'], null>;
}

export const DatabaseProject = BaseDatabaseItem.extend({
  name: zod.string(),
  source: zod.string(),
  sourceUrl: zod.string().nullable(),
  modrinthId: zod.string().nullable(),
  notes: zod.string().nullable()
});
export type DatabaseProject = zod.infer<typeof DatabaseProject>;
export interface ProjectSearchFilters extends DatabaseSearchFilters {
  source?: DatabaseProject['source'];
}

export const DatabasePanelGroup = BaseDatabaseItem.extend({
  name: zod.string(),
  channelId: zod.string(),
  messageId: zod.string().nullable()
});
export type DatabasePanelGroup = zod.infer<typeof DatabasePanelGroup>;
export interface PanelGroupSearchFilters extends DatabaseSearchFilters {
  channelId?: DatabasePanelGroup['channelId'];
}

export type DatabaseItem =
  | DatabaseCloseRequest
  | DatabasePanel
  | DatabaseSupportTeam
  | DatabaseTicket
  | DatabaseTicketBlacklistUser
  | DatabaseProject
  | DatabasePanelGroup;

export const DatabaseItemNames = [
  'closeRequest',
  'panel',
  'panelGroup',
  'project',
  'supportTeam',
  'ticket',
  'ticketBlacklistUser'
] as const;
export type DatabaseItemName = (typeof DatabaseItemNames)[number];
export function isDatabaseItemName(value: string): value is DatabaseItemName {
  return (DatabaseItemNames as readonly string[]).includes(value);
}
