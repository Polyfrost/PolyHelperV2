import BasicInteractionMetadata from '../../private/interactions/basic/BasicInteractionMetadata.ts';
import DiscordButton from '../../private/interactions/DiscordButton.ts';
import PolyHelperError from '../../../private/error.ts';
import { AttachmentBuilder, type ButtonInteraction, ComponentType, MessageFlags } from 'discord.js';
import { InteractionPermission, InteractionResponse, type InteractionWithGuild } from '../../../types/discord.ts';
import type Ticket from '../../../database/private/Ticket.ts';

class ViewTicketsFlatButton extends DiscordButton {
  override readonly metadata = new BasicInteractionMetadata('viewTicketsFlat')
    .setPermission(InteractionPermission.Support)
    .setResponse(InteractionResponse.Ephemeral);

  override async execute(interaction: InteractionWithGuild<ButtonInteraction>) {
    const stringSelect = interaction.message.components
      .filter((compontent) => compontent.type === ComponentType.ActionRow)
      .flatMap((compontent) => compontent.components)
      .filter((compontent) => compontent.type === ComponentType.StringSelect)
      .find((compontent) => compontent.customId === 'ticketsSearch');
    if (!stringSelect) throw new PolyHelperError('Could not find the list of ticket ids');
    const ticketIds = stringSelect.data.options.map((option) => option.value).filter((id) => id !== 'nothing');
    if (ticketIds.length === 0) throw new PolyHelperError('No ticket ids found');
    const tickets: { ticket: Ticket; top: string }[] = [];
    const errorMap: Record<string, string> = {};
    for (const ticketId of ticketIds) {
      const ticket = this.discord.application.database.getTicket(ticketId);
      if (!ticket) {
        errorMap[ticketId] = 'Could not find this ticket';
        continue;
      }
      tickets.push({ ticket, top: (await ticket.getStartingMessage()).url });
    }
    await interaction.followUp({
      content: tickets
        .map((ticket) => ticket.top)
        .map((url) => `<${url}>`)
        .join('\n'),
      files:
        Object.keys(errorMap).length === 0
          ? []
          : [new AttachmentBuilder(Buffer.from(JSON.stringify(errorMap, null, 2), 'utf8'), { name: 'errors.json' })],
      flags: MessageFlags.Ephemeral
    });
  }
}

export default ViewTicketsFlatButton;
