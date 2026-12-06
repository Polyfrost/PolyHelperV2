import DiscordCommand from '../private/interactions/commands/DiscordCommand.ts';
import DiscordCommandMetadata from '../private/interactions/commands/DiscordCommandMetadata.ts';
import PolyHelperError from '../../private/error.ts';
import {
  InteractionFlag,
  InteractionPermission,
  InteractionResponse,
  type InteractionWithGuild
} from '../../types/discord.ts';
import type { ChatInputCommandInteraction } from 'discord.js';
import type { ModmailTicket } from '../../types/modmail.ts';

class ModmailCommand extends DiscordCommand {
  override readonly metadata = new DiscordCommandMetadata()
    .setName('modmail')
    .setDescription('Manage DM support tickets')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('close')
        .setDescription('Close this modmail ticket')
        .addStringOption((option) => option.setName('reason').setDescription('Why the ticket is closed'))
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('add')
        .setDescription('Add a Discord user to this modmail ticket')
        .addUserOption((option) => option.setName('user').setDescription('The user to add').setRequired(true))
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('remove')
        .setDescription('Remove a Discord user from this modmail ticket')
        .addUserOption((option) => option.setName('user').setDescription('The user to remove').setRequired(true))
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('open')
        .setDescription('Open a modmail ticket with a Discord user')
        .addUserOption((option) => option.setName('user').setDescription('The user to contact').setRequired(true))
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('link')
        .setDescription('Link a Minecraft account to a Discord user, so both are one person in tickets')
        .addUserOption((option) => option.setName('user').setDescription('The Discord user').setRequired(true))
        .addStringOption((option) =>
          option.setName('minecraft').setDescription('Their Minecraft username').setRequired(true)
        )
    )
    .setResponse(InteractionResponse.Ephemeral)
    .setPermission(InteractionPermission.Support)
    .setFlags(InteractionFlag.ModmailFlag);

  private getModmailTicket(interaction: InteractionWithGuild<ChatInputCommandInteraction>): ModmailTicket {
    const ticket = this.discord.application.modmail.store.getTicketByThread(interaction.channelId);
    if (!ticket) throw new PolyHelperError('Run this inside a modmail ticket thread');
    return ticket;
  }

  async executeClose(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    const { modmail } = this.discord.application;
    const ticket = this.getModmailTicket(interaction);
    await interaction.followUp({ content: 'Closing...' });
    await modmail.close(ticket.id, modmail.staffIdentityForDiscordUser(interaction.user), this.getReason(interaction));
  }

  async executeAdd(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    if (!this.discord.application.modmail.enabled) throw new PolyHelperError('Modmail is disabled');
    const ticket = this.getModmailTicket(interaction);
    await this.discord.application.modmail.addDiscordParticipant(
      ticket.id,
      interaction.options.getUser('user', true),
      interaction.user
    );
    await interaction.followUp({ content: 'Added.' });
  }

  async executeRemove(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    const ticket = this.getModmailTicket(interaction);
    await this.discord.application.modmail.removeParticipant(
      ticket.id,
      interaction.options.getUser('user', true),
      interaction.user
    );
    await interaction.followUp({ content: 'Removed.' });
  }

  async executeOpen(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    const { modmail } = this.discord.application;
    if (!modmail.enabled) throw new PolyHelperError('Modmail is disabled');
    const user = interaction.options.getUser('user', true);
    const { ticket, opened } = await modmail.ticketFor(modmail.identityForDiscordUser(user), 'discord', user);
    if (!opened) return await interaction.followUp({ content: `They already have a ticket: <#${ticket.threadId}>` });
    await interaction.followUp({ content: `Opened <#${ticket.threadId}>. Messages there are sent to ${user}.` });
  }

  async executeLink(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    const user = interaction.options.getUser('user', true);
    const { name, uuid } = await this.discord.application.modmail.linkMinecraft(
      user,
      interaction.options.getString('minecraft', true)
    );
    await interaction.followUp({ content: `Linked ${user} to Minecraft \`${name}\` (\`${uuid}\`).` });
  }

  override execute(): Promise<any> {
    throw new PolyHelperError('Invalid subcommand found');
  }
}

export default ModmailCommand;
