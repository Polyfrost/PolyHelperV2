import zod from 'zod';

export enum ConfigChangeType {
  Move,
  Delete,
  Transform
}

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export interface JsonObject {
  [key: string]: JsonValue;
}

export type TransformFunction = (value: JsonValue, config: JsonObject) => JsonValue;

export interface MigrationRuleMove {
  key: string;
  change: ConfigChangeType.Move;
}

export interface MigrationRuleDelete {
  change: ConfigChangeType.Delete;
}

export interface MigrationRuleTransform {
  key: string;
  change: ConfigChangeType.Transform;
  transform: TransformFunction;
}

export type MigrationRule = MigrationRuleMove | MigrationRuleDelete | MigrationRuleTransform;
export type MigrationMap = Record<string, MigrationRule>;

export const ConfigDiscordRoleId = zod.string().meta({ description: 'Discord role id' });
export const ConfigDiscordChannelId = zod.string().meta({ description: 'Discord channel id' });
export const ConfigDiscordChannelIdGenerate = zod
  .string()
  .nullable()
  .meta({ description: 'Discord channel id. If null, an auto-generated channel will be used' });
export const ConfigDiscordChannelIdGenerateThread = zod
  .string()
  .nullable()
  .meta({ description: 'Discord channel id. If null, an auto-generated thread will be used' });

export const ConfigDiscordEmbedsColors = zod.enum(['Blue', 'Gray', 'Green', 'Pink', 'Red', 'Yellow']);
export type ConfigDiscordEmbedsColors = zod.infer<typeof ConfigDiscordEmbedsColors>;
export const ConfigDiscordEmbeds = zod
  .object({
    colors: zod.record(ConfigDiscordEmbedsColors, zod.string()).meta({ description: 'The default colors for embeds' })
  })
  .meta({
    description:
      "Configuration options for embeds. Note that embeds aren't normally used in this project but the colors are used still"
  });
export const ConfigDiscordRoles = zod
  .object({
    polyfrostTeam: ConfigDiscordRoleId,
    moderator: ConfigDiscordRoleId,
    support: ConfigDiscordRoleId,
    superContributor: ConfigDiscordRoleId,
    betaTesterPing: ConfigDiscordRoleId
  })
  .meta({ description: 'Configuration options the discord roles' });
export const ConfigDiscordChannels = zod
  .object({
    errorLog: ConfigDiscordChannelIdGenerate,
    ticketLogs: ConfigDiscordChannelIdGenerate,
    botLogs: ConfigDiscordChannelIdGenerate,
    sparkAnalysis: ConfigDiscordChannelIdGenerate,
    unansweredTickets: ConfigDiscordChannelId.nullable().meta({
      description: 'Discord channel id. If null, the unanswered tickets list is disabled'
    })
  })
  .meta({ description: 'Configuration options the discord channels' });
export const ConfigDiscordCategories = zod
  .object({ betaTesters: zod.string().meta({ description: "Beta Tester's category id" }) })
  .meta({ description: 'Configuration options the discord channels' });
export const ConfigDiscord = zod
  .object({
    token: zod.string().meta({ description: 'The Discord bot token used to authenticate' }),
    serverId: zod.string().meta({ description: 'The Discord server (guild) ID' }),
    roles: ConfigDiscordRoles,
    channels: ConfigDiscordChannels,
    categories: ConfigDiscordCategories,
    embeds: ConfigDiscordEmbeds
  })
  .meta({ description: 'Configuration options for discord related stuff' });

export const ConfigLogger = zod
  .object({
    saveToFiles: zod.boolean().meta({ description: 'Whether log output should be written to files' }),
    location: zod.string().meta({ description: 'The location of where these files should be saved' })
  })
  .meta({ description: 'Configuration options for the logger' });

export const ConfigOtherConfigBackups = zod
  .object({
    enabled: zod.boolean().meta({ description: 'Should config backups be made' }),
    location: zod.string().meta({ description: 'The location of where these files should be saved' })
  })
  .meta({ description: 'Configuration options for config backup system' });
export const ConfigOther = zod
  .object({
    configBackups: ConfigOtherConfigBackups,
    sqlitedb: zod.string().meta({ description: 'Path to the sqlite database' })
  })
  .meta({ description: "Configuration options for misc/other stuff or things that don't have a good location" });

export const ConfigSparkAnalysisJarCache = zod
  .object({
    location: zod.string().meta({ description: 'Folder where downloaded mod jars are cached' }),
    maxMB: zod.number().positive().meta({ description: 'Size limit of the jar cache in megabytes' })
  })
  .meta({ description: 'Cache for mod jars downloaded from Modrinth' });
export const ConfigSparkAnalysis = zod
  .object({
    enabled: zod.boolean().meta({ description: 'Should /spark analyze spark profiles with Claude' }),
    anthropicApiKey: zod.string().meta({ description: 'The Anthropic API key used to run the Claude agents' }),
    githubToken: zod
      .string()
      .nullable()
      .meta({ description: 'GitHub token used to read mod source code. If null, code search is unavailable' }),
    python: zod.string().meta({ description: 'The Python 3 command used to run the spark-analyzer skill script' }),
    model: zod.string().meta({ description: 'The Claude model that investigates the profile' }),
    helperModel: zod.string().meta({ description: 'The cheaper Claude model that reads source files for the agent' }),
    effort: zod.enum(['low', 'medium', 'high', 'xhigh', 'max']).meta({ description: 'Effort level of the agent' }),
    maxTurns: zod.number().int().positive().meta({ description: 'Most agent turns per analysis' }),
    costTarget: zod.number().positive().meta({ description: 'Spend in USD at which the agent is told to wrap up' }),
    costCap: zod.number().positive().meta({ description: 'Hard spend limit in USD per analysis' }),
    maxJars: zod.number().int().min(0).meta({ description: 'Most mod jars scanned per analysis' }),
    jarCache: ConfigSparkAnalysisJarCache
  })
  .meta({ description: 'Configuration options for spark profile analysis' });

export const ConfigModmailPolyPlus = zod
  .object({
    enabled: zod
      .boolean()
      .meta({ description: 'Should messages from the in-game Support chat be relayed to open tickets' }),
    apiUrl: zod.string().meta({ description: 'PolyPlus backend base URL, without a trailing slash' }),
    bridgeToken: zod.string().meta({ description: "The backend's SUPPORT_BRIDGE_TOKEN" })
  })
  .meta({ description: 'Bridge to in-game PolyPlus support chats' });
export const ConfigModmailBase = zod.object({
  pingRoleId: zod
    .string()
    .nullable()
    .meta({ description: 'Role pinged in the staff thread when a ticket opens. If null, nobody is pinged' }),
  maxUploadMB: zod
    .number()
    .positive()
    .meta({
      description:
        'Most bytes the bot re-uploads per message. Files past this total are sent as a link to the staff website'
    }),
  attachmentsLocation: zod.string().meta({ description: 'Folder where modmail attachments are saved' }),
  attachmentsMaxMB: zod
    .number()
    .positive()
    .meta({ description: 'Total size of saved attachments. Past it, new Discord attachments stay as Discord links' }),
  polyplus: ConfigModmailPolyPlus
});
export const ConfigModmail = zod
  .discriminatedUnion('enabled', [
    ConfigModmailBase.extend({
      enabled: zod.literal(true).meta({ description: 'Should modmail run' }),
      guildId: zod.string().meta({ description: 'Server the staff channel is in' }),
      channelId: zod
        .string()
        .meta({
          description:
            'Forum channel for modmail staff threads. Must be staff-only, since its threads inherit its permissions, and must not require tags'
        })
    }),
    ConfigModmailBase.extend({
      enabled: zod.literal(false).meta({ description: 'Should modmail run' }),
      guildId: zod.null().meta({ description: 'Must be null when modmail is disabled' }),
      channelId: zod.null().meta({ description: 'Must be null when modmail is disabled' })
    })
  ])
  .meta({ description: 'Configuration options for DM based support tickets' });

export const ConfigWeb = zod
  .object({
    enabled: zod.boolean().meta({ description: 'Should the staff website be served' }),
    port: zod.number().int().positive().meta({ description: 'Port the staff website listens on' }),
    publicUrl: zod
      .string()
      .regex(/^https?:\/\/[^/]+$/, 'Must be an origin like https://example.com, with no path or trailing slash')
      .meta({
        description: 'Public URL of the staff website, without a trailing slash. Used for links and Discord login'
      }),
    maxUploadMB: zod
      .number()
      .positive()
      .meta({ description: 'Largest upload for one website reply. Bigger Discord attachments stay as Discord links' }),
    clientSecret: zod
      .string()
      .meta({ description: "The Discord application's OAuth2 client secret, used for staff login" })
  })
  .meta({ description: 'Staff website for reading and answering modmail tickets' });

export const Config = zod.object({
  $schema: zod.string().meta({ description: '!IMPORTANT DO NOT TOUCH\nConfig schema format path' }),
  configVersion: zod
    .number()
    .int()
    .positive()
    .meta({ description: '!IMPORTANT DO NOT TOUCH\nConfig format version number' }),
  discord: ConfigDiscord,
  logger: ConfigLogger,
  sparkAnalysis: ConfigSparkAnalysis,
  modmail: ConfigModmail,
  web: ConfigWeb,
  other: ConfigOther
});
export type Config = zod.infer<typeof Config>;
