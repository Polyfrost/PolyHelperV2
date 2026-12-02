import { type Message, MessageType } from 'discord.js';
import type DiscordManager from '../DiscordManager.ts';

class MessageHandler {
  constructor(private readonly discord: DiscordManager) {}

  async onMessage(message: Message) {
    if (message.type === MessageType.ThreadCreated) await this.onThreadCreated(message);
    if (!message.inGuild()) await this.discord.application.modmail.onDirectMessage(message);
    if (message.channel.isThread() && !message.author.bot) {
      await this.onTicketMessage(message);
      await this.discord.application.modmail.onStaffThreadMessage(message);
    }
  }

  private async onThreadCreated(message: Message) {
    if (message.author.id !== message.client.user.id) return;
    await message.delete().catch();
  }

  private async onTicketMessage(message: Message) {
    const { database } = this.discord.application;
    const original = database.getTicketByThreadId(message.channelId);
    if (!original || original.closed) return;
    const isOwner = message.author.id === original.owner;
    const isSupport =
      !isOwner &&
      !message.system &&
      !original.hasMessageFromSupport &&
      (await original.isStaffMember(message.member).catch(() => false));
    const ticket = database.getTicketByThreadId(message.channelId);
    if (!ticket || ticket.closed) return;
    database.updateTicket({
      ...ticket.toJSON(),
      lastMessageTimestamp: Math.max(ticket.lastMessageTimestamp ?? 0, message.createdTimestamp),
      inactivityNoticeId: null,
      hasMessageFromOwner: ticket.hasMessageFromOwner || isOwner ? 1 : 0,
      hasMessageFromSupport: ticket.hasMessageFromSupport || isSupport ? 1 : 0
    });
  }
}

export default MessageHandler;
