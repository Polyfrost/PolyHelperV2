import BasicInteractionData from '../basic/BasicInteractionData.ts';
import { type AutocompleteOption, InteractionResponse, type InteractionWithGuild } from '../../../../types/discord.ts';
import { getReason, titleCaseFromCamel } from '../../../../utils/stringUtils.ts';
import type DiscordCommandMetadata from './DiscordCommandMetadata.ts';
import type { AutocompleteInteraction, ChatInputCommandInteraction } from 'discord.js';

abstract class DiscordCommand extends BasicInteractionData<ChatInputCommandInteraction, DiscordCommandMetadata> {
  shouldEphemeral(interaction: ChatInputCommandInteraction): boolean {
    return (
      interaction.options.getBoolean('hidden-response') ?? this.metadata.response === InteractionResponse.Ephemeral
    );
  }

  protected getReason(interaction: ChatInputCommandInteraction, required: boolean = false) {
    return getReason(interaction.options.getString('reason', required));
  }

  // eslint-disable-next-line require-await
  async autocomplete(interaction: InteractionWithGuild<AutocompleteInteraction>): Promise<AutocompleteOption[]> {
    const focusedOption = interaction.options.getFocused(true);

    switch (focusedOption.name) {
      case 'ticket-id':
        return this.discord.application.database
          .getTickets({ limit: 25 })
          .map((ticket) => ticket.toAutocompleteOption());
      case 'close-request-id':
        return this.discord.application.database
          .getCloseRequests({ limit: 25 })
          .map((closeRequest) => closeRequest.toAutocompleteOption());
      case 'closed-ticket-id':
        return this.discord.application.database
          .getTickets({ closed: true, limit: 25 })
          .map((ticket) => ticket.toAutocompleteOption());
      case 'same-group-panel-id':
        return this.discord.application.database
          .getPanels({ panelGroupId: this.getTicket(interaction).panel.group.id, limit: 25 })
          .map((panel) => panel.toAutocompleteOption());
      case 'panel-id':
        return this.discord.application.database.getPanels({ limit: 25 }).map((panel) => panel.toAutocompleteOption());
      case 'panel-group-id':
        return this.discord.application.database
          .getPanelGroups({ limit: 25 })
          .map((group) => group.toAutocompleteOption());
      case 'support-team-id':
        return this.discord.application.database
          .getSupportTeams({ limit: 25 })
          .map((panel) => panel.toAutocompleteOption());
      case 'script-name':
        return this.discord.application.scripts.scripts
          .map(({ metadata }) => ({ value: metadata.id, name: titleCaseFromCamel(metadata.id) }))
          .sort((a, b) => a.name.localeCompare(b.name));
      case 'project-with-gh':
        return this.discord.application.database
          .searchProjectNames(interaction.options.getFocused(true).value)
          .filter((project) => project.getGithubMetadata() !== null)
          .map((project) => project.toAutocompleteOption());
      case 'project':
        return this.discord.application.database
          .searchProjectNames(interaction.options.getFocused(true).value)
          .map((project) => project.toAutocompleteOption());
      default:
        return [{ name: 'No Values Found', value: 'UNKNOWN' }];
    }
  }
}

export default DiscordCommand;
