import ModmailStore from './ModmailStore.ts';
import PolyHelperError from '../private/error.ts';
import PolyPlusBridge from './PolyPlusBridge.ts';
import {
  type AnyThreadChannel,
  ChannelType,
  DiscordAPIError,
  type Message,
  RESTJSONErrorCodes,
  type TextChannel,
  ThreadAutoArchiveDuration,
  type User
} from 'discord.js';
import { isSupportMember } from '../utils/discordUtils.ts';
import { toDashedUuid } from '../utils/stringUtils.ts';
import { toError } from '../utils/miscUtils.ts';
import type Application from '../Application.ts';
import type { ModmailIdentity, ModmailTicket, PolyPlusSupportMessage } from '../types/modmail.ts';

const ModmailNotePrefix = '//';
const DiscordMessageLimit = 2000;

function userRelayText(sender: ModmailIdentity, content: string): string {
  return `**${sender.name}**:\n${content}`;
}

class ModmailManager {
  readonly store: ModmailStore;
  readonly polyplus: PolyPlusBridge;
  private readonly opening = new Map<string, Promise<ModmailTicket>>();
  private readonly queues = new Map<string, Promise<unknown>>();
  constructor(readonly application: Application) {
    this.store = new ModmailStore(() => application.database.connection);
    this.polyplus = new PolyPlusBridge(application);
  }

  get config() {
    return this.application.config.modmail;
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  private get client() {
    const { discord } = this.application;
    if (!discord.isClientOnline()) throw new PolyHelperError("The discord bot isn't online");
    return discord.client;
  }

  async getStaffChannel(): Promise<TextChannel> {
    const { config } = this;
    if (!config.enabled) throw new PolyHelperError('Modmail is disabled');
    const channel = await this.client.channels.fetch(config.channelId);
    if (channel?.type !== ChannelType.GuildText) throw new PolyHelperError('modmail.channelId must be a text channel');
    return channel;
  }

  async getThread(ticket: ModmailTicket): Promise<AnyThreadChannel> {
    const thread = await this.client.channels.fetch(ticket.threadId).catch((error: unknown) => {
      if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownChannel) {
        this.store.closeTicket(ticket.id, null, 'Staff thread was deleted');
      }
      throw error;
    });
    if (!thread?.isThread()) throw new PolyHelperError('Could not find the staff thread for this ticket');
    return thread;
  }

  identityForDiscordUser(user: User): ModmailIdentity {
    return this.store.ensureIdentity('discord', user.id, user.globalName ?? user.username);
  }

  /**
   * Live support status in the main server, also when the staff thread is in another server. Skips the member cache,
   * since the bot has no GuildMembers intent to keep roles current.
   */
  async isSupport(discordUserId: string): Promise<boolean> {
    const { discord } = this.application;
    if (!discord.isGuildReady()) throw new PolyHelperError('The main server is not loaded yet');
    const member = await discord.guild.members.fetch({ user: discordUserId, force: true }).catch((error: unknown) => {
      if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMember) return null;
      throw error;
    });
    return await isSupportMember(member);
  }

  private inOrder<T>(key: string, task: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(key) ?? Promise.resolve()).then(task);
    const tail = next.catch(() => undefined);
    this.queues.set(key, tail);
    void tail.then(() => {
      if (this.queues.get(key) === tail) this.queues.delete(key);
    });
    return next;
  }

  onTicket<T>(ticketId: string, task: (ticket: ModmailTicket) => Promise<T>): Promise<T> {
    return this.inOrder(`ticket:${ticketId}`, async () => {
      const ticket = this.store.getTicket(ticketId);
      if (!ticket) throw new PolyHelperError('This ticket no longer exists');
      return await task(ticket);
    });
  }

  async onStaffThreadMessage(message: Message) {
    if (!this.enabled || message.author.bot || message.system) return;
    const ticket = this.store.getTicketByThread(message.channelId);
    if (ticket) await this.onTicket(ticket.id, (current) => this.handleStaffThreadMessage(message, current));
  }

  private async handleStaffThreadMessage(message: Message, ticket: ModmailTicket) {
    if (message.content.startsWith(ModmailNotePrefix)) return;
    const support = await this.isSupport(message.author.id).catch((error: unknown) => {
      this.application.logError(toError(error));
      return null;
    });
    if (support && ticket.closed) {
      await message.reply('This ticket is closed. Nothing was sent.');
      return;
    }
    const links = message.attachments.map((attachment) => `${attachment.name}: ${attachment.url}`);
    const content = [message.content, ...links].filter(Boolean).join('\n');
    const delivered =
      support === true &&
      content !== '' &&
      (await this.relayFromStaff(ticket, this.identityForDiscordUser(message.author), content).catch(
        (error: unknown) => {
          this.application.logError(toError(error));
          return false;
        }
      ));
    await message.react(delivered ? '✅' : '❌').catch(() => null);
  }

  onPolyPlusMessage(message: PolyPlusSupportMessage): Promise<void> {
    return this.inOrder(`minecraft:${message.sender_uuid}`, () => this.handlePolyPlusMessage(message));
  }

  private async handlePolyPlusMessage(message: PolyPlusSupportMessage) {
    if (!this.enabled || this.store.getPolyPlusMessage(message.id)?.relayed) return;
    const groupId = String(message.group_id);
    const identity = this.store.ensureIdentity(
      'minecraft',
      message.sender_uuid,
      message.sender_username ?? message.sender_uuid
    );
    const staffLinked = this.store.getAccounts(identity.id).find((acc) => acc.platform === 'discord')?.externalId;
    const blacklist = [staffLinked, message.sender_discord_id]
      .filter((id) => id != null)
      .map((id) => this.application.database.getTicketBlacklistUserByUser(id))
      .find((entry) => entry?.active);
    if (blacklist) {
      await this.polyplus
        .send(groupId, `You are blacklisted from opening tickets. Reason: ${blacklist.reason}`)
        .catch((error: unknown) => this.application.logError(toError(error)));
      return;
    }

    const relayed = userRelayText(identity, message.content);
    if (relayed.length > DiscordMessageLimit) {
      await this.polyplus
        .send(groupId, `Message too long (${relayed.length}/${DiscordMessageLimit} characters). Nothing was sent.`)
        .catch(() => null);
      return;
    }

    // Support groups only hold their owner and the Support account, so the sender is always the group's owner.
    this.store.setAccountChannel('minecraft', message.sender_uuid, groupId);
    for (;;) {
      const { ticket, opened } = await this.ticketFor(identity);
      const handled = await this.onTicket(ticket.id, async (current) => {
        if (this.store.getOpenTicketFor(identity.id)?.id !== current.id) return false;
        if (opened) {
          await this.polyplus
            .send(groupId, 'Support ticket opened. Our support team will answer here.')
            .catch(() => null);
        }
        await this.relayFromUser(current, identity, message.content, message.id);
        return true;
      });
      if (handled) return;
    }
  }

  /** The identity's open ticket, or a new one. Concurrent calls for one identity share the same new ticket. */
  private async ticketFor(identity: ModmailIdentity): Promise<{ ticket: ModmailTicket; opened: boolean }> {
    const existing = this.store.getOpenTicketFor(identity.id);
    if (existing) return { ticket: existing, opened: false };
    const pending = this.opening.get(identity.id);
    if (pending) return { ticket: await pending, opened: false };
    const opening = this.openTicket(identity).finally(() => this.opening.delete(identity.id));
    this.opening.set(identity.id, opening);
    return { ticket: await opening, opened: true };
  }

  private async openTicket(identity: ModmailIdentity): Promise<ModmailTicket> {
    const channel = await this.getStaffChannel();
    const thread = await channel.threads.create({
      name: `ticket-${identity.name}`.slice(0, 100),
      autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
      reason: `Modmail ticket for ${identity.name}`
    });
    const ticket = this.store.insertTicket(thread.id, identity.id);
    const accounts = this.store
      .getAccounts(identity.id)
      .map((account) => `${account.platform}: \`${account.name}\` (\`${account.externalId}\`)`);
    await thread
      .send({
        content: [
          this.config.pingRoleId ? `<@&${this.config.pingRoleId}>` : null,
          `New ticket from **${identity.name}**`,
          ...accounts,
          `Messages here go to the user in-game. Start a message with \`${ModmailNotePrefix}\` to keep it internal.`
        ]
          .filter((line) => line !== null)
          .join('\n'),
        allowedMentions: { roles: this.config.pingRoleId ? [this.config.pingRoleId] : [] }
      })
      // The ticket row already exists, so throwing here would drop the user's first message.
      .catch((error: unknown) => this.application.logError(toError(error)));
    return ticket;
  }

  private async relayFromUser(ticket: ModmailTicket, sender: ModmailIdentity, content: string, polyplusId: number) {
    const message = this.store.insertMessage({
      ticketId: ticket.id,
      identityId: sender.id,
      platform: 'minecraft',
      content,
      polyplusId
    });
    if (message.relayed) return;
    const thread = await this.getThread(ticket);
    await this.unarchive(thread);
    await thread.send({ content: userRelayText(sender, content), allowedMentions: { parse: [] } });
    this.store.markRelayed(message.id);
  }

  private async relayFromStaff(ticket: ModmailTicket, staff: ModmailIdentity, content: string): Promise<boolean> {
    const text = `[${staff.name}] ${content}`;
    const max = await this.polyplus.getMaxMessageLength();
    const length = [...text].length;
    if (length > max) {
      await this.sendToThread(ticket, `Too long for in-game chat (${length}/${max} characters). Nothing was sent.`);
      return false;
    }
    const message = this.store.insertMessage({
      ticketId: ticket.id,
      identityId: staff.id,
      platform: 'discord',
      content
    });
    const failed = await this.sendToParticipants(ticket, text, message.id);
    if (failed.length > 0) await this.sendToThread(ticket, `Could not deliver to ${failed.join(', ')}`);
    return failed.length === 0;
  }

  close(ticketId: string, closer: ModmailIdentity, fullReason: string): Promise<void> {
    if (!this.enabled) throw new PolyHelperError('Modmail is disabled');
    return this.onTicket(ticketId, async (ticket) => {
      if (ticket.closed) throw new PolyHelperError('This ticket is already closed');
      const notice = (reason: string) =>
        `This support ticket was closed. Reason: ${reason}\nSend another message to open a new one.`;
      const room = (await this.polyplus.getMaxMessageLength()) - [...notice('')].length;
      const reason = [...fullReason].slice(0, Math.max(0, Math.min(1000, room))).join('');
      const failed = await this.sendToParticipants(ticket, notice(reason), ticket.id);
      const thread = await this.getThread(ticket);
      await this.unarchive(thread);
      await thread.send({
        content: [`Closed by **${closer.name}**: ${reason}`, ...failed.map((name) => `Could not notify ${name}`)]
          .join('\n')
          .slice(0, DiscordMessageLimit),
        allowedMentions: { parse: [] }
      });
      await thread.setName(`[Closed] ${thread.name}`.slice(0, 100)).catch(() => null);
      await thread.setArchived(true, `Modmail ticket closed by ${closer.name}`);
      this.store.closeTicket(ticket.id, closer.id, reason);
    });
  }

  async linkMinecraft(user: User, username: string): Promise<{ uuid: string; name: string }> {
    if (!this.enabled) throw new PolyHelperError('Modmail is disabled');
    const response = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(username)}`);
    const profile = response.ok ? ((await response.json()) as { id?: string; name: string }) : null;
    if (!profile?.id) {
      throw new PolyHelperError(`Could not find the Minecraft account \`${username}\``);
    }
    const uuid = toDashedUuid(profile.id);
    return this.inOrder(`discord:${user.id}`, () => {
      const identity = this.identityForDiscordUser(user);
      const replaced = this.store.getAccounts(identity.id).find((acc) => acc.platform === 'minecraft')?.externalId;
      const link = async () => {
        const existing = this.store.getAccount('minecraft', uuid);
        if (this.opening.has(identity.id) || (existing && this.opening.has(existing.identityId))) {
          throw new PolyHelperError('A ticket is still opening. Try again in a moment');
        }
        this.store.linkAccount(identity.id, 'minecraft', uuid, profile.name);
        return { uuid, name: profile.name };
      };
      /*
       * Also waits out the replaced account's queue, so its in-flight message can't land in this identity's ticket
       * after the switch. Locked in sorted order so two crossing relinks can't deadlock.
       */
      const [first, second] = [...new Set([uuid, replaced ?? uuid])].sort();
      return this.inOrder(`minecraft:${first!}`, () => (second ? this.inOrder(`minecraft:${second}`, link) : link()));
    });
  }

  private async sendToParticipants(ticket: ModmailTicket, text: string, idempotencyKey?: string): Promise<string[]> {
    const failed: string[] = [];
    for (const participant of this.store.getParticipants(ticket.id)) {
      const sent = await this.sendToMinecraft(participant, text, idempotencyKey).catch((error: unknown) => {
        this.application.logError(toError(error));
        return false;
      });
      if (!sent) failed.push(participant.name);
    }
    return failed;
  }

  private async sendToMinecraft(identity: ModmailIdentity, text: string, idempotencyKey?: string) {
    const groupId = this.store.getAccounts(identity.id).find((acc) => acc.platform === 'minecraft')?.channelId;
    if (!groupId) return false;
    await this.polyplus.send(groupId, text, idempotencyKey);
    return true;
  }

  private async sendToThread(ticket: ModmailTicket, content: string) {
    const thread = await this.getThread(ticket);
    await this.unarchive(thread);
    await thread.send({ content, allowedMentions: { parse: [] } });
  }

  private async unarchive(thread: AnyThreadChannel) {
    if (thread.archived) await thread.setArchived(false, 'New modmail activity');
  }
}

export default ModmailManager;
