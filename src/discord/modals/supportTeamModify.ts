import BasicInteractionMetadata from '../private/interactions/basic/BasicInteractionMetadata.ts';
import DiscordModal from '../private/interactions/DiscordModal.ts';
import { InteractionResponse, type InteractionWithGuild } from '../../types/discord.ts';
import type { BaseDatabaseItem, DatabaseSupportTeam } from '../../types/database.ts';
import type { ModalMessageModalSubmitInteraction } from 'discord.js';

class SupportTeamModifyModal extends DiscordModal {
  override readonly metadata = new BasicInteractionMetadata('supportTeamModify').setResponse(
    InteractionResponse.Ephemeral
  );

  override async execute(interaction: InteractionWithGuild<ModalMessageModalSubmitInteraction>) {
    const additionalRolesInput = this.getSelectedRoles(interaction, 'additionalRoles');
    const data: Omit<DatabaseSupportTeam, keyof BaseDatabaseItem> = {
      name: this.getTextInputValue(interaction, 'name', true),
      supportRole: this.getSelectedRole(interaction, 'supportRole', true),
      newTicketPingRole: this.getSelectedRole(interaction, 'newTicketPingRole', true),
      inactivityTicketPingRole: this.getSelectedRole(interaction, 'inactivityTicketPingRole', true),
      additionalRoles: additionalRolesInput.length > 0 ? additionalRolesInput.join(';') : null
    };

    const [id] = this.getArgs(interaction);
    if (id === undefined) {
      const supportTeam = this.discord.application.database.insertSupportTeam(data);
      await interaction.followUp({
        ...supportTeam.toMessageData(),
        content: `Support Team "${supportTeam.name}" created.`
      });
    } else {
      const supportTeam = this.discord.application.database.updateSupportTeam({ id, ...data });
      await interaction.followUp({ content: `Support Team "${supportTeam.name}" updated.` });
    }
  }
}

export default SupportTeamModifyModal;
