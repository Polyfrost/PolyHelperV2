import ButtonHandler from './handlers/ButtonHandler.ts';
import CommandHandler from './handlers/CommandHandler.ts';
import ContextMenuHandler from './handlers/ContextMenuHandler.ts';
import EventHandler from './handlers/EventHandler.ts';
import MessageHandler from './handlers/MessageHandler.ts';
import ModalHandler from './handlers/ModalHandler.ts';
import PolyHelperError from '../private/error.ts';
import StringSelectMenuHandler from './handlers/StringSelectMenuHandler.ts';
import UserSelectMenuHandler from './handlers/UserSelectMenuHandler.ts';
import {
  BaseInteraction,
  Client,
  Events,
  GatewayIntentBits,
  type Guild,
  Message,
  MessageFlags,
  Partials,
  PermissionFlagsBits,
  type SendableChannels
} from 'discord.js';
import { convertInteractionTypeToHuman } from '../utils/discordUtils.ts';
import { getCleanErrorEmbed, toError } from '../utils/miscUtils.ts';
import { safeListener } from '../utils/runtimeUtils.ts';
import { writeFile } from 'node:fs/promises';
import type Application from '../Application.ts';
import type BasicInteractionMetadata from './private/interactions/basic/BasicInteractionMetadata.ts';
import type DiscordCommandMetadata from './private/interactions/commands/DiscordCommandMetadata.ts';
import type { Config } from '../types/config.ts';
import type {
  DiscordManagerWithClient,
  DiscordManagerWithGuild,
  EmbedHelperField,
  InteractionTypes
} from '../types/discord.ts';
import type { Lifecycle, LifecycleState } from '../private/Lifecycle.ts';
import type { ValidErrors } from '../types/application.ts';

class DiscordManager implements Lifecycle {
  private state: LifecycleState = 'idle';
  private startPromise?: Promise<void>;
  readonly buttonHandler: ButtonHandler;
  readonly commandHandler: CommandHandler;
  readonly contextMenuHandler: ContextMenuHandler;
  readonly eventHandler: EventHandler;
  readonly messageHandler: MessageHandler;
  readonly modalHandler: ModalHandler;
  readonly stringSelectMenuHandler: StringSelectMenuHandler;
  readonly userSelectMenuHandler: UserSelectMenuHandler;
  client?: Client;
  guild?: Guild;
  constructor(readonly application: Application) {
    this.buttonHandler = new ButtonHandler(this);
    this.commandHandler = new CommandHandler(this);
    this.contextMenuHandler = new ContextMenuHandler(this);
    this.eventHandler = new EventHandler(this);
    this.messageHandler = new MessageHandler(this);
    this.modalHandler = new ModalHandler(this);
    this.stringSelectMenuHandler = new StringSelectMenuHandler(this);
    this.userSelectMenuHandler = new UserSelectMenuHandler(this);
  }

  start(): Promise<void> {
    if (this.state === 'running') return Promise.resolve();
    if (this.startPromise) return this.startPromise;
    this.state = 'starting';

    const client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.DirectMessages
      ],
      partials: [Partials.Channel]
    });
    client.discordManager = this;
    this.client = client;

    const readyPromise = new Promise<void>((resolve, reject) => {
      client.once(
        Events.ClientReady,
        safeListener(async () => {
          try {
            if (!this.isClientOnline() || !this.client.user) return;
            console.discord(`Logged in as ${this.client.user.username} (${this.client.user.id})!`);
            await this.loadGuild();
            this.client.user.setPresence({ activities: [{ name: 'Message Polyfrost Support for help!' }] });
            this.state = 'running';
            resolve();
          } catch (error: unknown) {
            reject(toError(error));
          }
        }, reject)
      );
    });

    client.on(
      Events.MessageCreate,
      safeListener((message) => this.messageHandler.onMessage(message), this.reportError)
    );
    client.on(
      Events.MessageUpdate,
      safeListener(
        (oldMessage, newMessage) => this.messageHandler.onMessageUpdate(oldMessage, newMessage),
        this.reportError
      )
    );
    client.on(
      Events.InteractionCreate,
      safeListener((interaction) => this.onInteraction(interaction), this.reportError)
    );
    client.on(
      Events.GuildAuditLogEntryCreate,
      safeListener((entry) => this.eventHandler.onGuildAuditLogEntryCreate(entry), this.reportError)
    );
    client.on(
      Events.GuildMemberAdd,
      safeListener((member) => this.eventHandler.onGuildMemberAdd(member), this.reportError)
    );
    client.on(
      Events.GuildMemberRemove,
      safeListener((member) => this.eventHandler.onGuildMemberRemove(member), this.reportError)
    );

    this.startPromise = (async () => {
      try {
        await this.commandHandler.deployRegisteredCommands();
        await client.login(this.application.config.discord.token);
        await readyPromise;
      } catch (error: unknown) {
        this.state = 'idle';
        client.removeAllListeners();
        await client.destroy().catch(console.error);
        if (this.client === client) this.client = undefined;
        throw toError(error);
      } finally {
        this.startPromise = undefined;
      }
    })();

    return this.startPromise;
  }

  async stop(): Promise<void> {
    if (this.state === 'stopping' || this.state === 'idle') return;
    this.state = 'stopping';
    const client = this.client;
    this.client = undefined;
    this.guild = undefined;
    if (client) {
      client.removeAllListeners();
      await client.destroy();
    }
    this.state = 'idle';
  }

  async loadGuild(): Promise<DiscordManagerWithGuild> {
    if (!this.isClientOnline()) {
      throw new PolyHelperError("The discord bot doesn't seam to be online? Please restart the application");
    }
    this.guild = await this.client.guilds.fetch(this.application.config.discord.serverId);
    console.discord(`Guild ready, successfully fetched ${this.guild.name} (${this.guild.id})`);
    if (!this.isGuildReady()) throw new PolyHelperError('Something went wrong loading the guild');
    return this;
  }

  isGuildReady(): this is DiscordManagerWithGuild {
    if (!this.isClientOnline()) return false;
    return this.guild?.id !== undefined;
  }

  isClientOnline(): this is DiscordManagerWithClient {
    return this.client?.isReady() === true;
  }

  hasClient(): this is DiscordManager & { client: Client } {
    return this.client !== undefined;
  }

  private async onInteraction(interaction: BaseInteraction) {
    if (interaction.isChatInputCommand()) await this.commandHandler.onInteraction(interaction);
    if (interaction.isAutocomplete()) await this.commandHandler.onAutocomplete(interaction);
    if (interaction.isButton()) await this.buttonHandler.onInteraction(interaction);
    if (interaction.isModalSubmit()) await this.modalHandler.onInteraction(interaction);
    if (interaction.isStringSelectMenu()) await this.stringSelectMenuHandler.onInteraction(interaction);
    if (interaction.isUserSelectMenu()) await this.userSelectMenuHandler.onInteraction(interaction);
    if (interaction.isContextMenuCommand()) await this.contextMenuHandler.onInteraction(interaction);
  }

  private getErrorContext(context: InteractionTypes | Message | null = null): EmbedHelperField[] {
    const extraData: EmbedHelperField[] = [];
    if (!context) return extraData;
    if (context instanceof BaseInteraction) {
      extraData.push({ name: 'Source', value: 'Discord Interaction' });
      extraData.push({ name: 'User', value: context.user, format: 'Discord User' });
      extraData.push({ name: 'Interaction Type', value: convertInteractionTypeToHuman(context.type) });
      if (context.isCommand()) {
        extraData.push({ name: 'Command', value: context.commandName, format: 'Small Block' });
      }
      if (context.isMessageComponent()) {
        extraData.push({ name: 'Id', value: context.customId, format: 'Small Block' });
        extraData.push({ name: 'Message', value: context.message.url });
      }
    }
    if (context instanceof Message) {
      extraData.push({ name: 'Source', value: 'Discord Message' });
      extraData.push({ name: 'Author', value: context.author, format: 'Discord User' });
      extraData.push({ name: 'URL', value: context.url });
    }
    if (context.channel) extraData.push({ name: 'Channel', value: context.channel, format: 'Discord Channel' });
    if (context.guild) extraData.push({ name: 'Guild', value: context.guild, format: 'Discord Guild' });
    return extraData;
  }

  async handleError(
    error: ValidErrors,
    context: InteractionTypes | Message | null = null,
    extraErrorData: EmbedHelperField[] = [],
    metadata: BasicInteractionMetadata | DiscordCommandMetadata | null = null
  ) {
    extraErrorData.push(...this.getErrorContext(context));
    await this.application.logError(error, extraErrorData);
    if (!context || !(context instanceof BaseInteraction)) return;

    if (context.isAutocomplete()) {
      try {
        await context.respond([]);
      } catch (e: unknown) {
        this.application.logError(toError(e));
      }
      return;
    }

    try {
      const embed = getCleanErrorEmbed(error, metadata);
      if (context.replied || context.deferred) {
        await context.followUp({ embeds: [embed], flags: MessageFlags.Ephemeral });
      } else {
        await context.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
      }
    } catch (e: unknown) {
      this.application.logError(toError(e));
    }
  }

  async getChannel(type: keyof Config['discord']['channels']): Promise<SendableChannels> {
    if (!this.isGuildReady()) {
      await this.loadGuild();
      throw new PolyHelperError("The discord server isn't ready. Please try again later");
    }
    const config = this.application.config.discord.channels[type];
    if (config === null) {
      if (!this.isGuildReady()) {
        throw new PolyHelperError("The discord server isn't ready. Please try again later");
      }

      const channel = await this.guild.channels.create({
        name: type,
        permissionOverwrites: [{ id: this.guild.id, deny: [PermissionFlagsBits.ViewChannel] }]
      });
      await this.setChannel(type, channel.id);
      await channel.send({ content: "New auto generated channel created. Please set it's permissions correctly" });
      return channel;
    }

    const channel = await this.client.channels.fetch(config);
    if (channel === null || !channel.isSendable()) throw new PolyHelperError(`Channel "${type}" not found!`);
    return channel;
  }

  async setChannel(type: keyof Config['discord']['channels'], id: string): Promise<void> {
    this.application.config.discord.channels[type] = id;
    const configPath = process.env.CONFIG_PATH ?? 'config.json';
    await writeFile(configPath, JSON.stringify(this.application.config, null, 2), 'utf-8');
  }

  private readonly reportError = (error: unknown): Promise<void> => this.handleError(toError(error));
}

export default DiscordManager;
