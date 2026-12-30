# Configuration

This document is generated from the Zod config schema in [`src/types/config.ts`](/src/types/config.ts)

# <Root>

| Key             | Type               | Description                                                                          |
| --------------- | ------------------ | ------------------------------------------------------------------------------------ |
| `$schema`       | `string`           | !IMPORTANT DO NOT TOUCH Config schema format path                                    |
| `configVersion` | `number`           | !IMPORTANT DO NOT TOUCH Config format version number                                 |
| `discord`       | `object`           | Configuration options for discord related stuff                                      |
| `logger`        | `object`           | Configuration options for the logger                                                 |
| `sparkAnalysis` | `object`           | Configuration options for spark profile analysis                                     |
| `modmail`       | `object OR object` | Configuration options for DM based support tickets                                   |
| `web`           | `object`           | Staff website for reading and answering modmail tickets                              |
| `other`         | `object`           | Configuration options for misc/other stuff or things that don't have a good location |

## discord

| Key          | Type     | Description                                                                                                           |
| ------------ | -------- | --------------------------------------------------------------------------------------------------------------------- |
| `token`      | `string` | The Discord bot token used to authenticate                                                                            |
| `serverId`   | `string` | The Discord server (guild) ID                                                                                         |
| `roles`      | `object` | Configuration options the discord roles                                                                               |
| `channels`   | `object` | Configuration options the discord channels                                                                            |
| `categories` | `object` | Configuration options the discord channels                                                                            |
| `embeds`     | `object` | Configuration options for embeds. Note that embeds aren't normally used in this project but the colors are used still |

### roles

| Key                | Type     | Description     |
| ------------------ | -------- | --------------- |
| `polyfrostTeam`    | `string` | Discord role id |
| `moderator`        | `string` | Discord role id |
| `support`          | `string` | Discord role id |
| `superContributor` | `string` | Discord role id |
| `betaTesterPing`   | `string` | Discord role id |

### channels

| Key                 | Type             | Description                                                          |
| ------------------- | ---------------- | -------------------------------------------------------------------- |
| `errorLog`          | `string OR null` | Discord channel id. If null, an auto-generated channel will be used  |
| `ticketLogs`        | `string OR null` | Discord channel id. If null, an auto-generated channel will be used  |
| `botLogs`           | `string OR null` | Discord channel id. If null, an auto-generated channel will be used  |
| `sparkAnalysis`     | `string OR null` | Discord channel id. If null, an auto-generated channel will be used  |
| `unansweredTickets` | `string OR null` | Discord channel id. If null, the unanswered tickets list is disabled |

### categories

| Key           | Type     | Description               |
| ------------- | -------- | ------------------------- |
| `betaTesters` | `string` | Beta Tester's category id |

### embeds

| Key      | Type                     | Description                   |
| -------- | ------------------------ | ----------------------------- |
| `colors` | `record<string, string>` | The default colors for embeds |

## logger

| Key           | Type      | Description                                       |
| ------------- | --------- | ------------------------------------------------- |
| `saveToFiles` | `boolean` | Whether log output should be written to files     |
| `location`    | `string`  | The location of where these files should be saved |

## sparkAnalysis

| Key               | Type                                  | Description                                                                    |
| ----------------- | ------------------------------------- | ------------------------------------------------------------------------------ |
| `enabled`         | `boolean`                             | Should /spark analyze spark profiles with Claude                               |
| `anthropicApiKey` | `string`                              | The Anthropic API key used to run the Claude agents                            |
| `githubToken`     | `string OR null`                      | GitHub token used to read mod source code. If null, code search is unavailable |
| `python`          | `string`                              | The Python 3 command used to run the spark-analyzer skill script               |
| `model`           | `string`                              | The Claude model that investigates the profile                                 |
| `helperModel`     | `string`                              | The cheaper Claude model that reads source files for the agent                 |
| `effort`          | `enum(low, medium, high, xhigh, max)` | Effort level of the agent                                                      |
| `maxTurns`        | `number`                              | Most agent turns per analysis                                                  |
| `costTarget`      | `number`                              | Spend in USD at which the agent is told to wrap up                             |
| `costCap`         | `number`                              | Hard spend limit in USD per analysis                                           |
| `maxJars`         | `number`                              | Most mod jars scanned per analysis                                             |
| `jarCache`        | `object`                              | Cache for mod jars downloaded from Modrinth                                    |

### jarCache

| Key        | Type     | Description                                 |
| ---------- | -------- | ------------------------------------------- |
| `location` | `string` | Folder where downloaded mod jars are cached |
| `maxMB`    | `number` | Size limit of the jar cache in megabytes    |

## modmail

| Key                   | Type             | Description                                                                                                                       |
| --------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `pingRoleId`          | `string OR null` | Role pinged in the staff thread when a ticket opens. If null, nobody is pinged                                                    |
| `maxUploadMB`         | `number`         | Most bytes the bot re-uploads per message. Files past this total are sent as a link to the staff website                          |
| `attachmentsLocation` | `string`         | Folder where modmail attachments are saved                                                                                        |
| `attachmentsMaxMB`    | `number`         | Total size of saved attachments. Past it, new Discord attachments stay as Discord links                                           |
| `polyplus`            | `object`         | Bridge to in-game PolyPlus support chats                                                                                          |
| `enabled`             | `literal(true)`  | Should modmail run                                                                                                                |
| `guildId`             | `string`         | Server the staff channel is in                                                                                                    |
| `channelId`           | `string`         | Forum channel for modmail staff threads. Must be staff-only, since its threads inherit its permissions, and must not require tags |

### polyplus

| Key           | Type      | Description                                                              |
| ------------- | --------- | ------------------------------------------------------------------------ |
| `enabled`     | `boolean` | Should messages from the in-game Support chat be relayed to open tickets |
| `apiUrl`      | `string`  | PolyPlus backend base URL, without a trailing slash                      |
| `bridgeToken` | `string`  | The backend's SUPPORT_BRIDGE_TOKEN                                       |

## web

| Key            | Type      | Description                                                                                 |
| -------------- | --------- | ------------------------------------------------------------------------------------------- |
| `enabled`      | `boolean` | Should the staff website be served                                                          |
| `port`         | `number`  | Port the staff website listens on                                                           |
| `publicUrl`    | `string`  | Public URL of the staff website, without a trailing slash. Used for links and Discord login |
| `maxUploadMB`  | `number`  | Largest upload for one website reply. Bigger Discord attachments stay as Discord links      |
| `clientSecret` | `string`  | The Discord application's OAuth2 client secret, used for staff login                        |

## other

| Key             | Type     | Description                                    |
| --------------- | -------- | ---------------------------------------------- |
| `configBackups` | `object` | Configuration options for config backup system |
| `sqlitedb`      | `string` | Path to the sqlite database                    |

### configBackups

| Key        | Type      | Description                                       |
| ---------- | --------- | ------------------------------------------------- |
| `enabled`  | `boolean` | Should config backups be made                     |
| `location` | `string`  | The location of where these files should be saved |

---

This document is [auto generated](/scripts/docs/Configuration.ts) and was last updated on
`Wed, 30 Dec 2026 16:26:32 GMT` (`1798647992946`)

To update this document please run `pnpm docgen` or contact a maintainer and ask them to update it.

---

Feel free to reach out to the maintainers directly on Discord.
[@amber.rip](https://discord.com/users/1276524855445164098)
