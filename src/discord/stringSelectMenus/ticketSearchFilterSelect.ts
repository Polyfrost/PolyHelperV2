import Application from '../../Application.ts';
import BasicInteractionMetadata from '../private/interactions/basic/BasicInteractionMetadata.ts';
import DiscordStringSelectMenu from '../private/interactions/DiscordStringSelectMenu.ts';
import PolyHelperError from '../../private/error.ts';
import { InteractionPermission, InteractionResponse, type InteractionWithGuild } from '../../types/discord.ts';
import { getSearchContainer } from '../private/ComponentHelper.ts';
import type { StringSelectMenuInteraction } from 'discord.js';
import type { TicketSearch } from '../../types/misc.ts';

class TicketSearchFilterSelect extends DiscordStringSelectMenu {
  override readonly metadata = new BasicInteractionMetadata('ticketSearchFilterSelect')
    .setResponse(InteractionResponse.Update)
    .setPermission(InteractionPermission.Support);

  override async execute(interaction: InteractionWithGuild<StringSelectMenuInteraction>) {
    const [searchId, filter] = this.getArgs(interaction);
    if (!searchId || !filter) throw new PolyHelperError('Could not find the ticket search filter');
    const search = Application.cache.get<TicketSearch>(`ticket:search:${searchId}`);
    if (!search) throw new PolyHelperError('These ticket search filters have expired. Run the search again.');

    const value = interaction.values[0];
    if (value === undefined) throw new PolyHelperError(`Could not get the "${filter}" ticket filter`);

    switch (filter) {
      case 'panelId':
        search.panelId = value === '__any__' ? undefined : value;
        break;
      case 'pinned':
      case 'closed':
      case 'inactivitySilenced':
      case 'hasAutoClose':
      case 'hasMessageFromOwner':
      case 'hasMessageFromSupport':
        if (value === 'any') search[filter] = undefined;
        else if (value === 'true') search[filter] = true;
        else if (value === 'false') search[filter] = false;
        else throw new PolyHelperError(`Invalid value for the "${filter}" ticket filter`);
        break;
      case 'sort':
        if (value === 'any') search.sort = undefined;
        else if (value === 'None') search.sort = 'None';
        else if (value === 'LastUpdated') search.sort = 'LastUpdated';
        else if (value === 'OpeningTimestamp') search.sort = 'OpeningTimestamp';
        else if (value === 'LastMessageTimestamp') search.sort = 'LastMessageTimestamp';
        break;
      case 'sortDirection':
        if (value === 'any') search.sortDirection = undefined;
        else if (value === 'ASC') search.sortDirection = 'ASC';
        else if (value === 'DESC') search.sortDirection = 'DESC';
        break;
      default:
        throw new PolyHelperError(`Invalid ticket search filter "${filter}"`);
    }

    Application.cache.set<TicketSearch>(`ticket:search:${searchId}`, search);
    await interaction.editReply({
      components: [
        getSearchContainer(
          search,
          this.discord.application.database.getPanels(),
          search.taggedProjectId ? this.discord.application.database.getProject(search.taggedProjectId) : undefined,
          searchId
        )
      ]
    });
  }
}

export default TicketSearchFilterSelect;
