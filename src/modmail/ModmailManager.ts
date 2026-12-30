import EmbedHelper from '../discord/private/EmbedHelper.ts';
import ModmailStore from './ModmailStore.ts';
import PolyHelperError from '../private/error.ts';
import {
  type AnyThreadChannel,
  type Attachment,
  type AttachmentPayload,
  DiscordAPIError,
  type Message,
  RESTJSONErrorCodes,
  type User
} from 'discord.js';
import { Readable } from 'node:stream';
import { createWriteStream } from 'node:fs';
import { getUserDisplayName, isSupportMember } from '../utils/discordUtils.ts';
import { join } from 'node:path';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { splitMessage } from '../utils/stringUtils.ts';
import { toError } from '../utils/miscUtils.ts';
import type Application from '../Application.ts';
import type {
  ModmailAttachment,
  ModmailIdentity,
  ModmailParticipant,
  ModmailPlatform,
  ModmailTicket,
  SavedAttachment
} from '../types/modmail.ts';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

const ModmailNotePrefix = '//';
const DiscordMessageLimit = 2000;
const SupportRedirect = 'For support, please message **Polyfrost Support** (<@1582033854523244720>).';
const UnsupportedMessageReply =
  'Only text and files can be sent. Forwards, stickers and polls are not supported. Nothing was sent.';

const isUnsupportedMessage = (message: Message) =>
  (!message.content && !message.attachments.size) ||
  message.messageSnapshots.size > 0 ||
  message.stickers.size > 0 ||
  Boolean(message.poll);

class ModmailManager {
  readonly store: ModmailStore;
  private readonly queues = new Map<string, Promise<unknown>>();
  private savedBytes?: number;
  constructor(readonly application: Application) {
    this.store = new ModmailStore(() => application.database.connection);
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
    return this.store.ensureIdentity('discord', user.id, `@${user.username}`);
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

  /** Runs `task` on the identity's open ticket. Returns false if there is none. */
  private async onSenderTicket(
    identity: ModmailIdentity,
    task: (ticket: ModmailTicket) => Promise<void>
  ): Promise<boolean> {
    for (;;) {
      const ticket = this.store.getOpenTicketFor(identity.id);
      if (!ticket) return false;
      const handled = await this.onTicket(ticket.id, async (current) => {
        if (this.store.getOpenTicketFor(identity.id)?.id !== current.id) return false;
        await task(current);
        return true;
      });
      if (handled) return true;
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

    try {
      const identity = this.identityForDiscordUser(message.author);
      const handled = await this.onSenderTicket(identity, async (ticket) => {
        if (isUnsupportedMessage(message)) {
          await message.reply(UnsupportedMessageReply).catch(() => null);
          return;
        }
        const attachments = await this.saveDiscordAttachments(message);
        this.store.setParticipant(ticket.id, identity.id, 'discord');
        await this.relayFromUser(ticket, identity, message.content, attachments);
        await message.react('✅').catch(() => null);
      });
      if (!handled) await message.reply(SupportRedirect);
    } catch (error) {
      await message.reply('Could not reach the support team. Please send this again later.').catch(() => null);
      throw error;
    }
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

  async relayFromUser(ticket: ModmailTicket, sender: ModmailIdentity, content: string, attachments: SavedAttachment[]) {
    this.saveMessage(
      { ticketId: ticket.id, identityId: sender.id, platform: 'discord', content, internal: 0 },
      attachments
    );
    await this.postToThread(ticket, `**${sender.name}** (discord)`, content, attachments);
    const failed: string[] = [];
    for (const participant of this.store.getParticipants(ticket.id)) {
      if (participant.id === sender.id) continue;
      const ok = await this.deliver(participant, sender, false, content, attachments).catch(() => false);
      if (!ok) failed.push(participant.name);
    }
    await this.reportUndelivered(ticket, failed).catch((error: unknown) => this.application.logError(toError(error)));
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
    this.saveMessage(
      { ticketId: ticket.id, identityId: staff.id, platform: origin, content, internal: 0 },
      attachments
    );
    let delivered = false;
    const failed: string[] = [];
    for (const participant of this.store.getParticipants(ticket.id)) {
      if (participant.id === staff.id) continue;
      const ok = await this.deliver(participant, staff, true, content, attachments, discordUser).catch(() => false);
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
          `This support ticket was closed. Reason: ${reason}\n${SupportRedirect}`
        ).catch(() => false);
      }
      const thread = await this.getThread(ticket);
      await this.unarchive(thread);
      await thread.send({ content: `Closed by **${closer.name}**: ${reason}`, allowedMentions: { parse: [] } });
      await thread.setName(`[Closed] ${thread.name}`.slice(0, 100)).catch(() => null);
      await thread.setLocked(true, `Modmail ticket closed by ${closer.name}`);
      await thread.setArchived(true, `Modmail ticket closed by ${closer.name}`);
    });
  }

  addDiscordParticipant(ticketId: string, user: User, executor: User): Promise<void> {
    return this.onTicket(ticketId, async (ticket) => {
      if (ticket.closed) throw new PolyHelperError('This ticket is closed');
      const identity = this.identityForDiscordUser(user);
      const other = this.store.getOpenTicketFor(identity.id);
      if (other && other.id !== ticket.id) {
        throw new PolyHelperError(`${user} is already in another open ticket`);
      }
      this.store.setParticipant(ticket.id, identity.id, 'discord');
      const notified = await this.deliverNotice(
        { ...identity, platform: 'discord' },
        'Added to a support ticket',
        `@${executor.username} added you to a support ticket. Messages you send here go to it.`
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

  private async deliver(
    participant: ModmailParticipant,
    sender: ModmailIdentity,
    asStaff: boolean,
    content: string,
    attachments: SavedAttachment[],
    discordUser?: User
  ): Promise<boolean> {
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
    const user = await this.getDiscordUser(participant);
    if (!user) return false;
    await user.send({ embeds: [new EmbedHelper().setTitle(title).setDescription(description)] });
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
