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
  type Message,
  RESTJSONErrorCodes,
  type TextChannel,
  ThreadAutoArchiveDuration,
  type User
} from 'discord.js';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { getUserDisplayName, isSupportMember } from '../utils/discordUtils.ts';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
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

/** The first chunk keeps `key`; later ones get a UUID derived from it, since the backend only takes UUID keys. */
function chunkKey(key: string, index: number): string {
  return index === 0 ? key : toDashedUuid(createHash('sha1').update(`${key}:${index}`).digest('hex'));
}

class ModmailManager {
  readonly store: ModmailStore;
  readonly polyplus: PolyPlusBridge;
  private readonly opening = new Map<string, Promise<ModmailTicket>>();
  private readonly dmQueues = new Map<string, Promise<void>>();
  constructor(readonly application: Application) {
    this.store = new ModmailStore(() => application.database.connection);
    this.polyplus = new PolyPlusBridge(application);
  }

  get config() {
    return this.application.config.modmail;
  }

  get enabled(): boolean {
    return this.config.enabled && this.config.channelId !== null;
  }

  private get client() {
    const { discord } = this.application;
    if (!discord.isClientOnline()) throw new PolyHelperError("The discord bot isn't online");
    return discord.client;
  }

  async getStaffChannel(): Promise<TextChannel> {
    if (!this.config.channelId) throw new PolyHelperError('modmail.channelId is not set');
    const channel = await this.client.channels.fetch(this.config.channelId);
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
    if (!this.config.web.enabled) return null;
    return `${this.config.web.publicUrl}/files/${attachment.id}/${encodeURIComponent(attachment.name)}`;
  }

  filePath(id: string): string {
    return join(this.config.attachmentsLocation, id);
  }

  ticketUrl(ticket: ModmailTicket): string | null {
    return this.config.web.enabled ? `${this.config.web.publicUrl}/t/${ticket.id}` : null;
  }

  /** Handles one author's DMs in the order they arrive. */
  onDirectMessage(message: Message): Promise<void> {
    const authorId = message.author.id;
    const next = (this.dmQueues.get(authorId) ?? Promise.resolve()).then(() => this.handleDirectMessage(message));
    const tail = next.catch(() => undefined);
    this.dmQueues.set(authorId, tail);
    void tail.then(() => {
      if (this.dmQueues.get(authorId) === tail) this.dmQueues.delete(authorId);
    });
    return next;
  }

  private async handleDirectMessage(message: Message) {
    if (!this.enabled || message.author.bot || message.system) return;
    const blacklist = this.application.database.getTicketBlacklistUserByUser(message.author.id);
    if (blacklist?.active) {
      await message.reply({ embeds: [blacklist.toUserEmbed()] });
      return;
    }

    try {
      const attachments = await this.saveDiscordAttachments(message);
      const identity = this.identityForDiscordUser(message.author);
      const { ticket, opened } = await this.ticketFor(identity, 'discord', message.author);
      if (opened) {
        await message
          .reply({
            embeds: [
              new EmbedHelper()
                .setTitle('Support ticket opened')
                .setDescription('Our support team will answer here. Send any logs, screenshots or videos in this chat.')
            ]
          })
          .catch((error: unknown) => this.application.logError(toError(error)));
      }
      this.store.setParticipant(ticket.id, identity.id, 'discord');
      await this.relayFromUser(ticket, identity, 'discord', message.content, attachments);
    } catch (error) {
      await message.reply('Could not reach the support team. Please send this again later.').catch(() => null);
      throw error;
    }
    await message.react('✅').catch(() => null);
  }

  async onStaffThreadMessage(message: Message) {
    if (!this.enabled || message.author.bot || message.system) return;
    const ticket = this.store.getTicketByThread(message.channelId);
    if (!ticket || !(await this.isSupport(message.author.id))) return;
    const staff = this.staffIdentityForDiscordUser(message.author);
    const internal = message.content.startsWith(ModmailNotePrefix);
    if (!internal && ticket.closed) {
      await message.reply('This ticket is closed. Nothing was sent.');
      return;
    }
    const attachments = await this.saveDiscordAttachments(message);
    if (internal) {
      this.store.insertMessage(
        { ticketId: ticket.id, identityId: staff.id, platform: 'discord', content: message.content, internal: 1 },
        attachments
      );
      return;
    }
    const delivered = await this.relayFromStaff(ticket, staff, 'discord', message.content, attachments, message.author);
    await message.react(delivered ? '✅' : '❌').catch(() => null);
  }

  async onPolyPlusMessage(message: PolyPlusSupportMessage) {
    if (!this.enabled) return;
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
        .send(groupId, `You are blacklisted from opening tickets. Reason: ${blacklist.reason}`, null)
        .catch(() => null);
      return;
    }

    // Support groups only hold their owner and the Support account, so the sender is always the group's owner.
    this.store.setAccountChannel('minecraft', message.sender_uuid, groupId);
    const { ticket, opened } = await this.ticketFor(identity, 'minecraft');
    if (opened) {
      await this.polyplus
        .send(groupId, 'Support ticket opened. Our support team will answer here.', null)
        .catch(() => null);
    }
    this.store.setParticipant(ticket.id, identity.id, 'minecraft');
    await this.relayFromUser(ticket, identity, 'minecraft', message.content, [], message.id);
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
    const thread = await channel.threads.create({
      name: `ticket-${identity.name}`.slice(0, 100),
      autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
      reason: `Modmail ticket for ${identity.name}`
    });
    const ticket = this.store.insertTicket(thread.id, identity.id, platform);
    const accounts = this.store
      .getAccounts(identity.id)
      .map((account) => `${account.platform}: \`${account.name}\` (\`${account.externalId}\`)`);
    const webUrl = this.ticketUrl(ticket);
    await thread
      .send({
        content: [
          this.config.pingRoleId ? `<@&${this.config.pingRoleId}>` : null,
          `New ticket from **${identity.name}**${discordUser ? ` (${discordUser})` : ''}`,
          ...accounts,
          webUrl ? `Web: <${webUrl}>` : null,
          `Messages here go to the user. Start a message with \`${ModmailNotePrefix}\` to keep it internal.`
        ]
          .filter((line) => line !== null)
          .join('\n'),
        allowedMentions: { roles: this.config.pingRoleId ? [this.config.pingRoleId] : [] }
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
    const message = this.store.insertMessage(
      { ticketId: ticket.id, identityId: sender.id, platform, content, internal: 0, polyplusId },
      attachments
    );
    await this.postToThread(ticket, `**${sender.name}** (${platform})`, content, attachments);
    const failed: string[] = [];
    for (const participant of this.store.getParticipants(ticket.id)) {
      if (participant.id === sender.id) continue;
      const ok = await this.deliver(participant, sender, false, message.id, content, attachments).catch(() => false);
      if (!ok) failed.push(participant.name);
    }
    await this.reportUndelivered(ticket, failed);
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
    const message = this.store.insertMessage(
      { ticketId: ticket.id, identityId: staff.id, platform: origin, content, internal: 0 },
      attachments
    );
    if (origin !== 'discord') {
      await this.postToThread(ticket, `**${staff.name}** (${origin})`, content, attachments).catch((error: unknown) =>
        this.application.logError(toError(error))
      );
    }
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

  async close(ticket: ModmailTicket, closer: ModmailIdentity, fullReason: string) {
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
  }

  async addDiscordParticipant(ticket: ModmailTicket, user: User, executor: User) {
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
  }

  async removeParticipant(ticket: ModmailTicket, user: User, executor: User) {
    const account = this.store.getAccount('discord', user.id);
    if (!account) throw new PolyHelperError('That user is not in this ticket');
    if (account.identityId === ticket.openedBy) throw new PolyHelperError("You can't remove who opened the ticket");
    this.store.removeParticipant(ticket.id, account.identityId);
    const thread = await this.getThread(ticket);
    await thread.send({ content: `${getUserDisplayName(executor)} removed ${user}`, allowedMentions: { parse: [] } });
  }

  async linkMinecraft(user: User, username: string): Promise<{ uuid: string; name: string }> {
    const response = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(username)}`);
    const profile = response.ok ? ((await response.json()) as { id?: string; name: string }) : null;
    if (!profile?.id) {
      throw new PolyHelperError(`Could not find the Minecraft account \`${username}\``);
    }
    const uuid = toDashedUuid(profile.id);
    const existing = this.store.getAccount('minecraft', uuid);
    const identity = this.identityForDiscordUser(user);
    if (this.opening.has(identity.id) || (existing && this.opening.has(existing.identityId))) {
      throw new PolyHelperError('A ticket is still opening. Try again in a moment');
    }
    this.store.linkAccount(identity.id, 'minecraft', uuid, profile.name);
    return { uuid, name: profile.name };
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
      const senderUuid = this.store.getAccounts(sender.id).find((acc) => acc.platform === 'minecraft')?.externalId;
      const text = [senderUuid ? '' : `[${sender.name}] `, content].join('');
      return await this.sendToMinecraft(
        participant,
        [text, ...links].filter(Boolean).join('\n'),
        senderUuid ?? null,
        messageId
      );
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
      return await this.sendToMinecraft(participant, `${title}. ${description}`, null);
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

  private async sendToMinecraft(
    participant: ModmailParticipant,
    text: string,
    asUuid: string | null,
    idempotencyKey?: string
  ) {
    const groupId = this.getChannel(participant, 'minecraft');
    if (!this.polyplus.enabled || !groupId) return false;
    const max = await this.polyplus.getMaxMessageLength();
    for (const [index, chunk] of splitMessage(text, max).entries()) {
      if (!chunk.trim()) continue;
      await this.polyplus.send(groupId, chunk, asUuid, idempotencyKey && chunkKey(idempotencyKey, index));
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
  }

  private splitAttachments(attachments: SavedAttachment[]): { files: AttachmentPayload[]; links: string[] } {
    const maxBytes = this.config.maxUploadMB * 1024 * 1024;
    const files: AttachmentPayload[] = [];
    const links: string[] = [];
    for (const attachment of attachments) {
      if (!attachment.remoteUrl && attachment.size <= maxBytes && files.length < 10) {
        files.push({ attachment: this.filePath(attachment.id), name: attachment.name });
        continue;
      }
      const url = this.fileUrl(attachment) ?? attachment.sourceUrl;
      links.push(url ? `[${attachment.name}](${url})` : `${attachment.name} (too big to send)`);
    }
    return { files, links };
  }

  async saveUpload(file: File): Promise<SavedAttachment> {
    const id = crypto.randomUUID();
    await mkdir(this.config.attachmentsLocation, { recursive: true });
    await pipeline(Readable.fromWeb(file.stream() as WebReadableStream), createWriteStream(this.filePath(id)));
    return {
      id,
      name: file.name || 'file',
      contentType: file.type || null,
      size: file.size,
      remoteUrl: null,
      sourceUrl: null
    };
  }

  private async saveDiscordAttachments(message: Message): Promise<SavedAttachment[]> {
    return await Promise.all(message.attachments.map((attachment) => this.saveDiscordAttachment(attachment)));
  }

  // ponytail: no quota or retention for saved files, only a per-file cap. Add cleanup if the folder grows too big.
  private async saveDiscordAttachment(attachment: Attachment): Promise<SavedAttachment> {
    const id = crypto.randomUUID();
    const saved = {
      id,
      name: attachment.name,
      contentType: attachment.contentType,
      size: attachment.size,
      sourceUrl: attachment.url
    };
    // Discord CDN links expire, so this only keeps big files reachable for a while.
    if (attachment.size > this.config.web.maxUploadMB * 1024 * 1024) return { ...saved, remoteUrl: attachment.url };
    try {
      await mkdir(this.config.attachmentsLocation, { recursive: true });
      const response = await fetch(attachment.url, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok || !response.body) {
        throw new PolyHelperError(`Could not download ${attachment.name} (${response.status})`);
      }
      await pipeline(Readable.fromWeb(response.body as WebReadableStream), createWriteStream(this.filePath(id)));
      return { ...saved, remoteUrl: null };
    } catch (error) {
      this.application.logError(toError(error));
      return { ...saved, remoteUrl: attachment.url };
    }
  }
}

export { ModmailNotePrefix };
export default ModmailManager;
