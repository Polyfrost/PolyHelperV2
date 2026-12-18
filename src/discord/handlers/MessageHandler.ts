import { type Message, MessageFlags, MessageType, type PartialMessage, type User } from 'discord.js';
import { getMessageSender, isSupportMember } from '../../utils/discordUtils.ts';
import type DiscordManager from '../DiscordManager.ts';

class MessageHandler {
  private readonly staffPingCounts = new Map<string, number>();

  constructor(private readonly discord: DiscordManager) {}

  async onMessage(message: Message) {
    if (message.type === MessageType.ThreadCreated) await this.onThreadCreated(message);
    if (!message.inGuild()) await this.discord.application.modmail.onDirectMessage(message);
    if (!message.channel.isThread()) return;
    const sender = getMessageSender(message);
    if (sender) await this.onTicketMessage(message, sender);
    if (!message.author.bot) await this.discord.application.modmail.onStaffThreadMessage(message);
  }

  /** A deferred command reply only counts once it stops loading. */
  async onMessageUpdate(oldMessage: Message | PartialMessage, newMessage: Message) {
    if (!oldMessage.flags.has(MessageFlags.Loading) || newMessage.flags.has(MessageFlags.Loading)) return;
    await this.onMessage(newMessage);
  }

  private async onThreadCreated(message: Message) {
    if (message.author.id !== message.client.user.id) return;
    await message.delete().catch();
  }

  private async onTicketMessage(message: Message, sender: User) {
    const { database } = this.discord.application;
    const original = database.getTicketByThreadId(message.channelId);
    if (!original || original.closed) {
      this.staffPingCounts.delete(message.channelId);
      return;
    }
    const isOwner = sender.id === original.owner;
    const isSupport =
      !isOwner &&
      !message.system &&
      !original.hasMessageFromSupport &&
      (await original
        .isStaffMember(
          message.author.bot
            ? ((await message.guild?.members.fetch(sender.id).catch(() => null)) ?? null)
            : message.member
        )
        .catch(() => false));
    const ticket = database.getTicketByThreadId(message.channelId);
    if (!ticket || ticket.closed) return;
    database.updateTicket({
      ...ticket.toJSON(),
      lastMessageTimestamp: Math.max(ticket.lastMessageTimestamp ?? 0, message.createdTimestamp),
      inactivityNoticeId: null,
      hasMessageFromOwner: ticket.hasMessageFromOwner || isOwner ? 1 : 0,
      hasMessageFromSupport: ticket.hasMessageFromSupport || isSupport ? 1 : 0
    });
    if (!message.author.bot) await this.onStaffPingCheck(message);
  }

  private async onStaffPingCheck(message: Message) {
    let mentionedSupportMembers = 0;
    for (const user of message.mentions.users.values()) {
      const member =
        message.mentions.members?.get(user.id) ?? (await message.guild?.members.fetch(user.id).catch(() => null));
      if (member && (await isSupportMember(member))) mentionedSupportMembers++;
    }
    if (mentionedSupportMembers === 0) return this.staffPingCounts.delete(message.channelId);
    const author = message.member ?? (await message.guild?.members.fetch(message.author.id).catch(() => null));
    if (author && (await isSupportMember(author))) return this.staffPingCounts.delete(message.channelId);
    const pings = (this.staffPingCounts.get(message.channelId) ?? 0) + mentionedSupportMembers;
    if (pings < 3) return this.staffPingCounts.set(message.channelId, pings);
    this.staffPingCounts.set(message.channelId, 0);
    if (message.channel.isSendable()) {
      await message.reply({
        content:
          'Please do not ping our support team excessively. We are humans with lives too. We are trying our best]\n-# This is an automated message'
      });
    }
  }
}

export default MessageHandler;
