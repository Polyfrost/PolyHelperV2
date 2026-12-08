import EmbedHelper from '../discord/private/EmbedHelper.ts';
import ModmailStore from './ModmailStore.ts';
import PolyHelperError from '../private/error.ts';
import PolyPlusBridge from './PolyPlusBridge.ts';
import {
  type AnyThreadChannel,
  type Attachment,
  type AttachmentPayload,
  ChannelType,
  DiscordAPIError,
  type ForumChannel,
  type Message,
  RESTJSONErrorCodes,
  ThreadAutoArchiveDuration,
  type User
} from 'discord.js';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { getUserDisplayName, isSupportMember } from '../utils/discordUtils.ts';
import { join } from 'node:path';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { splitMessage, toDashedUuid } from '../utils/stringUtils.ts';
import { toError } from '../utils/miscUtils.ts';
import type Application from '../Application.ts';
import type {
  ModmailAttachment,
  ModmailIdentity,
  ModmailParticipant,
  ModmailPlatform,
  ModmailTicket,
  PolyPlusSupportMessage,
  SavedAttachment
} from '../types/modmail.ts';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

const ModmailNotePrefix = '//';
const DiscordMessageLimit = 2000;
const UnsupportedMessageReply =
  'Only text and files can be sent. Forwards, stickers and polls are not supported. Nothing was sent.';

const isUnsupportedMessage = (message: Message) =>
  (!message.content && !message.attachments.size) ||
  message.messageSnapshots.size > 0 ||
  message.stickers.size > 0 ||
  Boolean(message.poll);

/** The first chunk keeps `key`; later ones get a UUID derived from it, since the backend only takes UUID keys. */
function chunkKey(key: string, index: number): string {
  return index === 0 ? key : toDashedUuid(createHash('sha1').update(`${key}:${index}`).digest('hex'));
}

class ModmailManager {
  readonly store: ModmailStore;
  readonly polyplus: PolyPlusBridge;
  private readonly opening = new Map<string, Promise<ModmailTicket>>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private savedBytes?: number;
  constructor(readonly application: Application) {
    this.store = new ModmailStore(() => application.database.connection);
    this.polyplus = new PolyPlusBridge(application);
  }

  get config() {
    return this.application.config.modmail;
  }

  get webConfig() {
    return this.application.config.web;
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  private get client() {
    const { discord } = this.application;
    if (!discord.isClientOnline()) throw new PolyHelperError("The discord bot isn't online");
    return discord.client;
  }

  async getStaffChannel(): Promise<ForumChannel> {
    if (!this.config.enabled) throw new PolyHelperError('Modmail is disabled');
    const channel = await this.client.channels.fetch(this.config.channelId);
    if (channel?.type !== ChannelType.GuildForum) {
      throw new PolyHelperError('modmail.channelId must be a forum channel');
    }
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

  staffIdentityForDiscordUser(user: User): ModmailIdentity {
    const identity = this.identityForDiscordUser(user);
    if (!identity.staff) this.store.setStaff(identity.id, true);
    return { ...identity, staff: 1 };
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

  fileUrl(attachment: Pick<ModmailAttachment, 'id' | 'name' | 'remoteUrl'>): string | null {
    if (attachment.remoteUrl) return attachment.remoteUrl;
    if (!this.webConfig.enabled) return null;
    return `${this.webConfig.publicUrl}/modmail/files/${attachment.id}`;
  }

  filePath(id: string): string {
    return join(this.config.attachmentsLocation, id);
  }

  ticketUrl(ticket: ModmailTicket): string | null {
    return this.webConfig.enabled ? `${this.webConfig.publicUrl}/modmail/tickets/${ticket.id}` : null;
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

  private async onSenderTicket(
    identity: ModmailIdentity,
    platform: ModmailPlatform,
    discordUser: User | undefined,
    task: (ticket: ModmailTicket, opened: boolean) => Promise<void>
  ) {
    for (;;) {
      const { ticket, opened } = await this.ticketFor(identity, platform, discordUser);
      const handled = await this.onTicket(ticket.id, async (current) => {
        if (this.store.getOpenTicketFor(identity.id)?.id !== current.id) return false;
        await task(current, opened);
        return true;
      });
      if (handled) return;
    }
  }

  onDirectMessage(message: Message): Promise<void> {
    return this.inOrder(`discord:${message.author.id}`, () => this.handleDirectMessage(message));
  }

  private async handleDirectMessage(message: Message) {
    if (!this.enabled || message.author.bot || message.system) return;
    const blacklist = this.application.database.getTicketBlacklistUserByUser(message.author.id);
    if (blacklist?.active) {
      await message.reply({ embeds: [blacklist.toUserEmbed()] });
      return;
    }
    if (isUnsupportedMessage(message)) {
      await message.reply(UnsupportedMessageReply).catch(() => null);
      return;
    }

    try {
      const identity = this.identityForDiscordUser(message.author);
      await this.onSenderTicket(identity, 'discord', message.author, async (ticket, opened) => {
        if (opened) {
          await message
            .reply({
              embeds: [
                new EmbedHelper()
                  .setTitle('Support ticket opened')
                  .setDescription(
                    'Our support team will answer here. Send any logs, screenshots or videos in this chat.'
                  )
              ]
            })
            .catch((error: unknown) => this.application.logError(toError(error)));
        }
        const attachments = await this.saveDiscordAttachments(message);
        this.store.setParticipant(ticket.id, identity.id, 'discord');
        await this.relayFromUser(ticket, identity, 'discord', message.content, attachments);
      });
    } catch (error) {
      await message.reply('Could not reach the support team. Please send this again later.').catch(() => null);
      throw error;
    }
    await message.react('✅').catch(() => null);
  }

  async onStaffThreadMessage(message: Message) {
    if (!this.enabled || message.author.bot || message.system) return;
    const ticket = this.store.getTicketByThread(message.channelId);
    if (!ticket) return;
    await this.onTicket(ticket.id, (current) => this.handleStaffThreadMessage(message, current)).catch(
      async (error: unknown) => {
        await message.react('❌').catch(() => null);
        throw error;
      }
    );
  }

  private async handleStaffThreadMessage(message: Message, ticket: ModmailTicket) {
    if (!(await this.isSupport(message.author.id))) return;
    if (isUnsupportedMessage(message)) {
      await message.reply(UnsupportedMessageReply);
      return;
    }
    const staff = this.staffIdentityForDiscordUser(message.author);
    const internal = message.content.startsWith(ModmailNotePrefix);
    if (!internal && ticket.closed) {
      await message.reply('This ticket is closed. Nothing was sent.');
      return;
    }
    const attachments = await this.saveDiscordAttachments(message);
    if (internal) {
      this.saveMessage(
        { ticketId: ticket.id, identityId: staff.id, platform: 'discord', content: message.content, internal: 1 },
        attachments
      );
      return;
    }
    const delivered = await this.relayFromStaff(ticket, staff, 'discord', message.content, attachments, message.author);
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
    const discordId = this.store.getAccounts(identity.id).find((acc) => acc.platform === 'discord')?.externalId;
    const blacklist =
      discordId === undefined ? null : this.application.database.getTicketBlacklistUserByUser(discordId);
    if (blacklist?.active) {
      await this.polyplus
        .send(groupId, `You are blacklisted from opening tickets. Reason: ${blacklist.reason}`)
        .catch(() => null);
      return;
    }

    // Support groups only hold their owner and the Support account, so the sender is always the group's owner.
    this.store.setAccountChannel('minecraft', message.sender_uuid, groupId);
    await this.onSenderTicket(identity, 'minecraft', undefined, async (ticket, opened) => {
      if (opened) {
        await this.polyplus
          .send(groupId, 'Support ticket opened. Our support team will answer here.')
          .catch(() => null);
      }
      this.store.setParticipant(ticket.id, identity.id, 'minecraft');
      await this.relayFromUser(ticket, identity, 'minecraft', message.content, [], message.id);
    });
  }

  /** The identity's open ticket, or a new one. Concurrent calls for one identity share the same new ticket. */
  async ticketFor(
    identity: ModmailIdentity,
    platform: ModmailPlatform,
    discordUser?: User
  ): Promise<{ ticket: ModmailTicket; opened: boolean }> {
    const existing = this.store.getOpenTicketFor(identity.id);
    if (existing) return { ticket: existing, opened: false };
    const pending = this.opening.get(identity.id);
    if (pending) return { ticket: await pending, opened: false };
    const opening = this.openTicket(identity, platform, discordUser).finally(() => this.opening.delete(identity.id));
    this.opening.set(identity.id, opening);
    return { ticket: await opening, opened: true };
  }

  private async openTicket(
    identity: ModmailIdentity,
    platform: ModmailPlatform,
    discordUser?: User
  ): Promise<ModmailTicket> {
    const channel = await this.getStaffChannel();
    const accounts = this.store
      .getAccounts(identity.id)
      .map((account) => `${account.platform}: \`${account.name}\` (\`${account.externalId}\`)`);
    const thread = await channel.threads.create({
      name: `ticket-${identity.name}`.slice(0, 100),
      autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
      message: {
        content: [
          this.config.pingRoleId ? `<@&${this.config.pingRoleId}>` : null,
          `New ticket from **${identity.name}**${discordUser ? ` (${discordUser})` : ''}`,
          ...accounts
        ]
          .filter((line) => line !== null)
          .join('\n'),
        allowedMentions: { roles: this.config.pingRoleId ? [this.config.pingRoleId] : [] }
      },
      reason: `Modmail ticket for ${identity.name}`
    });
    const ticket = this.store.insertTicket(thread.id, identity.id, platform);
    const webUrl = this.ticketUrl(ticket);
    await thread
      .send({
        content: [
          webUrl ? `Web: <${webUrl}>` : null,
          `Messages here go to the user. Start a message with \`${ModmailNotePrefix}\` to keep it internal.`
        ]
          .filter((line) => line !== null)
          .join('\n'),
        allowedMentions: { parse: [] }
      })
      // The ticket row already exists, so throwing here would drop the user's first message.
      .catch((error: unknown) => this.application.logError(toError(error)));
    return ticket;
  }

  async relayFromUser(
    ticket: ModmailTicket,
    sender: ModmailIdentity,
    platform: ModmailPlatform,
    content: string,
    attachments: SavedAttachment[],
    polyplusId?: number
  ) {
    const message = this.saveMessage(
      { ticketId: ticket.id, identityId: sender.id, platform, content, internal: 0, polyplusId },
      attachments
    );
    if (message.relayed) return;
    await this.postToThread(ticket, `**${sender.name}** (${platform})`, content, attachments);
    const failed: string[] = [];
    for (const participant of this.store.getParticipants(ticket.id)) {
      if (participant.id === sender.id) continue;
      const ok = await this.deliver(participant, sender, false, message.id, content, attachments).catch(() => false);
      if (!ok) failed.push(participant.name);
    }
    await this.reportUndelivered(ticket, failed).catch((error: unknown) => this.application.logError(toError(error)));
    this.store.markRelayed(message.id);
  }

  /** Sends a staff reply to every participant. Returns whether at least one of them got it. */
  async relayFromStaff(
    ticket: ModmailTicket,
    staff: ModmailIdentity,
    origin: ModmailPlatform | 'web',
    content: string,
    attachments: SavedAttachment[],
    discordUser?: User
  ): Promise<boolean> {
    if (origin !== 'discord') {
      await this.postToThread(ticket, `**${staff.name}** (${origin})`, content, attachments).catch((error: unknown) => {
        this.discardAttachments(attachments);
        throw error;
      });
    }
    const message = this.saveMessage(
      { ticketId: ticket.id, identityId: staff.id, platform: origin, content, internal: 0 },
      attachments
    );
    let delivered = false;
    const failed: string[] = [];
    for (const participant of this.store.getParticipants(ticket.id)) {
      if (participant.id === staff.id) continue;
      const ok = await this.deliver(participant, staff, true, message.id, content, attachments, discordUser).catch(
        () => false
      );
      if (ok) delivered = true;
      else failed.push(participant.name);
    }
    await this.reportUndelivered(ticket, failed);
    return delivered;
  }

  private async reportUndelivered(ticket: ModmailTicket, failed: string[]) {
    if (failed.length === 0) return;
    const thread = await this.getThread(ticket);
    await this.unarchive(thread);
    await thread.send({ content: `Could not deliver to ${failed.join(', ')}`, allowedMentions: { parse: [] } });
  }

  close(ticketId: string, closer: ModmailIdentity, fullReason: string): Promise<void> {
    return this.onTicket(ticketId, async (ticket) => {
      if (ticket.closed) throw new PolyHelperError('This ticket is already closed');
      const reason = fullReason.slice(0, 1000);
      this.store.closeTicket(ticket.id, closer.id, reason);
      for (const participant of this.store.getParticipants(ticket.id)) {
        await this.deliverNotice(
          participant,
          'Ticket closed',
          `This support ticket was closed. Reason: ${reason}\nSend another message to open a new one.`
        ).catch(() => false);
      }
      const thread = await this.getThread(ticket);
      await this.unarchive(thread);
      await thread.send({ content: `Closed by **${closer.name}**: ${reason}`, allowedMentions: { parse: [] } });
      await thread.setName(`[Closed] ${thread.name}`.slice(0, 100)).catch(() => null);
      await thread.setArchived(true, `Modmail ticket closed by ${closer.name}`);
      await thread.setLocked(true, `Modmail ticket closed by ${closer.name}`);
    });
  }

  addDiscordParticipant(ticketId: string, user: User, executor: User): Promise<void> {
    return this.onTicket(ticketId, async (ticket) => {
      if (ticket.closed) throw new PolyHelperError('This ticket is closed');
      const identity = this.identityForDiscordUser(user);
      const other = this.store.getOpenTicketFor(identity.id);
      if (this.opening.has(identity.id) || (other && other.id !== ticket.id)) {
        throw new PolyHelperError(`${user} is already in another open ticket`);
      }
      this.store.setParticipant(ticket.id, identity.id, 'discord');
      const notified = await this.deliverNotice(
        { ...identity, platform: 'discord' },
        'Added to a support ticket',
        `${executor.globalName ?? executor.username} added you to a support ticket. Messages you send here go to it.`
      ).catch(() => false);
      const thread = await this.getThread(ticket);
      await thread.send({
        content: `${getUserDisplayName(executor)} added ${user}${notified ? '' : " (couldn't DM them)"}`,
        allowedMentions: { parse: [] }
      });
    });
  }

  removeParticipant(ticketId: string, user: User, executor: User): Promise<void> {
    return this.onTicket(ticketId, async (ticket) => {
      const account = this.store.getAccount('discord', user.id);
      const inTicket =
        account && this.store.getParticipants(ticket.id).some((participant) => participant.id === account.identityId);
      if (!inTicket) throw new PolyHelperError('That user is not in this ticket');
      if (account.identityId === ticket.openedBy) throw new PolyHelperError("You can't remove who opened the ticket");
      this.store.removeParticipant(ticket.id, account.identityId);
      const thread = await this.getThread(ticket);
      await thread.send({ content: `${getUserDisplayName(executor)} removed ${user}`, allowedMentions: { parse: [] } });
    });
  }

  async linkMinecraft(user: User, username: string): Promise<{ uuid: string; name: string }> {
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

  private async deliver(
    participant: ModmailParticipant,
    sender: ModmailIdentity,
    asStaff: boolean,
    messageId: string,
    content: string,
    attachments: SavedAttachment[],
    discordUser?: User
  ): Promise<boolean> {
    if (participant.platform === 'minecraft') {
      const links = attachments.map((attachment) => {
        const url = this.fileUrl(attachment) ?? attachment.sourceUrl;
        return url ? `${attachment.name}: ${url}` : attachment.name;
      });
      return await this.sendToMinecraft(participant, [`[${sender.name}] ${content}`, ...links].join('\n'), messageId);
    }
    if (participant.platform !== 'discord') return false;
    const user = await this.getDiscordUser(participant);
    if (!user) return false;
    const { files, links } = this.splitAttachments(attachments);
    const chunks = splitMessage([content, ...links].filter(Boolean).join('\n'), EmbedHelper.embedDescriptionLimit);
    for (const [index, chunk] of chunks.entries()) {
      const embed = new EmbedHelper()
        .setAuthor({
          name: asStaff ? `${sender.name} (Support)` : sender.name,
          iconURL: discordUser?.displayAvatarURL()
        })
        .setDescription(chunk || null)
        .setColor(asStaff ? 'Blue' : 'Gray');
      await user.send({ embeds: [embed], files: index === chunks.length - 1 ? files : [] });
    }
    return true;
  }

  private async deliverNotice(participant: ModmailParticipant, title: string, description: string) {
    if (participant.platform === 'minecraft') {
      return await this.sendToMinecraft(participant, `${title}. ${description}`);
    }
    if (participant.platform !== 'discord') return false;
    const user = await this.getDiscordUser(participant);
    if (!user) return false;
    await user.send({ embeds: [new EmbedHelper().setTitle(title).setDescription(description)] });
    return true;
  }

  private getChannel(identity: Pick<ModmailIdentity, 'id'>, platform: ModmailPlatform): string | null {
    return this.store.getAccounts(identity.id).find((acc) => acc.platform === platform)?.channelId ?? null;
  }

  private async sendToMinecraft(participant: ModmailParticipant, text: string, idempotencyKey?: string) {
    const groupId = this.getChannel(participant, 'minecraft');
    if (!this.polyplus.enabled || !groupId) return false;
    const max = await this.polyplus.getMaxMessageLength();
    for (const [index, chunk] of splitMessage(text, max).entries()) {
      if (!chunk.trim()) continue;
      await this.polyplus.send(groupId, chunk, idempotencyKey && chunkKey(idempotencyKey, index));
    }
    return true;
  }

  private async getDiscordUser(identity: Pick<ModmailIdentity, 'id'>): Promise<User | null> {
    const account = this.store.getAccounts(identity.id).find((acc) => acc.platform === 'discord');
    if (!account) return null;
    return await this.client.users.fetch(account.externalId).catch(() => null);
  }

  async postToThread(ticket: ModmailTicket, header: string, content: string, attachments: SavedAttachment[]) {
    const thread = await this.getThread(ticket);
    await this.unarchive(thread);
    const { files, links } = this.splitAttachments(attachments);
    const chunks = splitMessage([`${header}:`, content, ...links].filter(Boolean).join('\n'), DiscordMessageLimit);
    for (const [index, chunk] of chunks.entries()) {
      await thread.send({
        content: chunk,
        files: index === chunks.length - 1 ? files : [],
        allowedMentions: { parse: [] }
      });
    }
  }

  private async unarchive(thread: AnyThreadChannel) {
    if (thread.archived) await thread.setArchived(false, 'New modmail activity');
    if (thread.locked) await thread.setLocked(false, 'New modmail activity');
  }

  private splitAttachments(attachments: SavedAttachment[]): { files: AttachmentPayload[]; links: string[] } {
    const maxBytes = this.config.maxUploadMB * 1024 * 1024;
    const files: AttachmentPayload[] = [];
    const links: string[] = [];
    let totalBytes = 0;
    for (const attachment of attachments) {
      if (!attachment.remoteUrl && totalBytes + attachment.size <= maxBytes && files.length < 10) {
        files.push({ attachment: this.filePath(attachment.id), name: attachment.name });
        totalBytes += attachment.size;
        continue;
      }
      const url = this.fileUrl(attachment) ?? attachment.sourceUrl;
      links.push(url ? `[${attachment.name}](${url})` : `${attachment.name} (too big to send)`);
    }
    return { files, links };
  }

  private async saveDiscordAttachments(message: Message): Promise<SavedAttachment[]> {
    return await Promise.all(message.attachments.map((attachment) => this.saveDiscordAttachment(attachment)));
  }

  private async saveDiscordAttachment(attachment: Attachment): Promise<SavedAttachment> {
    const id = crypto.randomUUID();
    const saved = {
      id,
      name: attachment.name,
      contentType: attachment.contentType,
      size: attachment.size,
      sourceUrl: attachment.url
    };
    if (attachment.size > this.webConfig.maxUploadMB * 1024 * 1024 || !this.reserveBytes(attachment.size)) {
      return { ...saved, remoteUrl: attachment.url };
    }
    try {
      await mkdir(this.config.attachmentsLocation, { recursive: true });
      const response = await fetch(attachment.url, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok || !response.body) {
        throw new PolyHelperError(`Could not download ${attachment.name} (${response.status})`);
      }
      await pipeline(Readable.fromWeb(response.body as WebReadableStream), createWriteStream(this.filePath(id)));
      return { ...saved, remoteUrl: null };
    } catch (error) {
      this.discardAttachments([{ ...saved, remoteUrl: null }]);
      this.application.logError(toError(error));
      return { ...saved, remoteUrl: attachment.url };
    }
  }

  async saveUpload(file: File): Promise<SavedAttachment> {
    if (file.size > this.webConfig.maxUploadMB * 1024 * 1024) {
      throw new PolyHelperError(`Upload exceeds the ${this.webConfig.maxUploadMB} MB limit`);
    }
    const saved: SavedAttachment = {
      id: crypto.randomUUID(),
      name: file.name,
      contentType: file.type || null,
      size: file.size,
      sourceUrl: null,
      remoteUrl: null
    };
    if (!this.reserveBytes(saved.size)) throw new PolyHelperError('Modmail attachment storage is full');
    try {
      await mkdir(this.config.attachmentsLocation, { recursive: true });
      await writeFile(this.filePath(saved.id), new Uint8Array(await file.arrayBuffer()));
      return saved;
    } catch (error) {
      this.discardAttachments([saved]);
      throw error;
    }
  }

  async saveUploads(files: File[]): Promise<SavedAttachment[]> {
    const results = await Promise.allSettled(files.map((file) => this.saveUpload(file)));
    const saved = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
    const failure = results.find((result) => result.status === 'rejected');
    if (!failure) return saved;
    this.discardAttachments(saved);
    throw failure.reason;
  }

  private saveMessage(...args: Parameters<ModmailStore['insertMessage']>) {
    try {
      return this.store.insertMessage(...args);
    } catch (error) {
      this.discardAttachments(args[1]);
      throw error;
    }
  }

  discardAttachments(attachments: Pick<SavedAttachment, 'id' | 'size' | 'remoteUrl'>[]) {
    for (const attachment of attachments) {
      if (attachment.remoteUrl) continue;
      this.savedBytes! -= attachment.size;
      rm(this.filePath(attachment.id), { force: true }).catch((error: unknown) =>
        this.application.logError(toError(error))
      );
    }
  }

  private reserveBytes(size: number): boolean {
    this.savedBytes ??= this.store.getSavedAttachmentBytes();
    if (this.savedBytes + size > this.config.attachmentsMaxMB * 1024 * 1024) return false;
    this.savedBytes += size;
    return true;
  }
}

export { ModmailNotePrefix };
export default ModmailManager;
