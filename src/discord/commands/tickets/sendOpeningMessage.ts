import DiscordCommand from '../../private/interactions/commands/DiscordCommand.ts';
import DiscordCommandMetadata from '../../private/interactions/commands/DiscordCommandMetadata.ts';
import PolyHelperError from '../../../private/error.ts';
import { InteractionPermission, type InteractionWithGuild } from '../../../types/discord.ts';
import { isGuildMember } from '../../../utils/discordUtils.ts';
import type Ticket from '../../../database/private/Ticket.ts';
import type { ChatInputCommandInteraction } from 'discord.js';

class SendOpeningMessageCommand extends DiscordCommand {
  override readonly metadata = new DiscordCommandMetadata()
    .setName('send-opening-message')
    .setDescription('Resend the opening message')
    .addStringOption((option) =>
      option
        .setName('panel-id')
        .setDescription("the panel. Defaults to the current ticket's panel")
        .setAutocomplete(true)
    )
    .addUserOption((option) =>
      option
        .setName('user')
        .setDescription('The user you want to assign the opening message to. Defaults to ticket owner')
    )
    .setPermission(InteractionPermission.Support);

  private getFuckingTicket(interaction: InteractionWithGuild<ChatInputCommandInteraction>): Ticket | undefined {
    try {
      return this.getTicket(interaction);
    } catch {
      return undefined;
    }
  }

  override async execute(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    const ticket = this.getFuckingTicket(interaction);
    const panelId = interaction.options.getString('panel-id') ?? ticket?.panel.id;
    if (!panelId) throw new PolyHelperError('Please input a panel id since this is not inside of a ticket');
    const panel = this.discord.application.database.getPanel(panelId);
    if (!panel) throw new PolyHelperError('Could not find this panel?');
    const member = await (interaction.options.getMember('user') ?? ticket?.getOwnerDiscord() ?? interaction.member);
    if (!isGuildMember(member)) throw new PolyHelperError('Could not find that user');
    await interaction.followUp(panel.getStartingMessageData(member.user));
  }
}

export default SendOpeningMessageCommand;
