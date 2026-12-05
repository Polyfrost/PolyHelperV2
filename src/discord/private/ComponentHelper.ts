import Application from '../../Application.ts';
import PolyHelperError from '../../private/error.ts';
import {
  ActionRowBuilder,
  type BaseMessageOptions,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  CheckboxBuilder,
  ContainerBuilder,
  type HexColorString,
  LabelBuilder,
  ModalBuilder,
  type RGBTuple,
  RadioGroupBuilder,
  RadioGroupOptionBuilder,
  RoleSelectMenuBuilder,
  SectionBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder
} from 'discord.js';
import { ConfigDiscordEmbedsColors } from '../../types/config.ts';
import { hexToRgb } from '../../utils/miscUtils.ts';
import { readFileSync } from 'node:fs';
import { titleCaseFromCamel } from '../../utils/stringUtils.ts';
import type Panel from '../../database/private/Panel.ts';
import type PanelGroup from '../../database/private/PanelGroup.ts';
import type Project from '../../database/private/Project.ts';
import type SupportTeam from '../../database/private/SupportTeam.ts';
import type Ticket from '../../database/private/Ticket.ts';
import type {
  BaseDatabaseItem,
  DatabaseItemName,
  DatabasePanel,
  DatabasePanelGroup,
  DatabaseProject,
  DatabaseSupportTeam
} from '../../types/database.ts';
import type { MinimalRepository } from '../../types/github.ts';
import type { TicketSearch } from '../../types/misc.ts';

const config = JSON.parse(readFileSync('config.json', 'utf-8'));

export class PatchedContainerBuilder extends ContainerBuilder {
  constructor() {
    super();
    this.setAccentColor('Pink');
  }

  override setAccentColor(color?: ConfigDiscordEmbedsColors | HexColorString | RGBTuple | number): this {
    if (ConfigDiscordEmbedsColors.safeParse(color).success) {
      return super.setAccentColor(
        hexToRgb(config.discord.embeds.colors[color as ConfigDiscordEmbedsColors] as HexColorString)
      );
    }
    if (typeof color === 'string') {
      return super.setAccentColor(hexToRgb(color as HexColorString));
    }
    return super.setAccentColor(color);
  }
}

export function ViewInformationButton(ownerId: string): ButtonBuilder {
  return new ButtonBuilder()
    .setStyle(ButtonStyle.Secondary)
    .setLabel('View Information')
    .setCustomId(`viewInformation:${ownerId}`);
}

export function ViewCreditsButton(ownerId: string): ButtonBuilder {
  return new ButtonBuilder()
    .setStyle(ButtonStyle.Secondary)
    .setLabel('View Credits')
    .setCustomId(`viewCredits:${ownerId}`);
}

export function ViewSourceCodeButton(): ButtonBuilder {
  return new ButtonBuilder()
    .setStyle(ButtonStyle.Link)
    .setLabel('View Source Code')
    .setURL('https://github.com/Polyfrost/PolyHelperv2');
}

export function OpenTicketButton({
  id,
  buttonLabel,
  buttonStyle,
  buttonEmoji,
  enabled
}: Panel | DatabasePanel): ButtonBuilder {
  const button = new ButtonBuilder()
    .setStyle(buttonStyle)
    .setLabel(buttonLabel)
    .setCustomId(`openTicket:${id}`)
    .setDisabled(!Boolean(enabled));
  if (buttonEmoji) button.setEmoji(buttonEmoji);
  return button;
}

export function PanelGroupsStringSelectMenu(
  panels: (PanelGroup | DatabasePanelGroup)[],
  currentPanelGroup?: BaseDatabaseItem['id'],
  maxOptions: number = 25
): StringSelectMenuBuilder {
  const visiblePanelGroups = panels.slice(0, maxOptions);
  const selectedPanelGroup = currentPanelGroup ? panels.find((panel) => panel.id === currentPanelGroup) : undefined;
  if (selectedPanelGroup && !visiblePanelGroups.some((panel) => panel.id === selectedPanelGroup.id) && maxOptions > 0) {
    visiblePanelGroups[maxOptions - 1] = selectedPanelGroup;
  }

  return new StringSelectMenuBuilder().setOptions(
    visiblePanelGroups.map((group) =>
      new StringSelectMenuOptionBuilder()
        .setLabel(group.name)
        .setValue(group.id)
        .setDefault(currentPanelGroup === group.id)
    )
  );
}

export function BasicPanelModal(panelGroups: (PanelGroup | DatabasePanelGroup)[], panel?: Panel | DatabasePanel) {
  if (panelGroups.length === 0) {
    throw new PolyHelperError('No panel groups found. Please create one before creating a panel');
  }
  return new ModalBuilder().addLabelComponents(
    new LabelBuilder().setLabel('Panel Name').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('name')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setValue(panel?.name ?? '')
    ),
    new LabelBuilder().setLabel('Title').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('title')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setValue(panel?.title ?? '')
    ),
    new LabelBuilder().setLabel('Description').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('description')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setValue(panel?.description ?? '')
    ),
    new LabelBuilder().setLabel('Panel Group').setStringSelectMenuComponent(
      PanelGroupsStringSelectMenu(panelGroups, panel?.panelGroupId ?? undefined)
        .setCustomId('panelGroupId')
        .setMinValues(1)
        .setMaxValues(1)
    ),
    new LabelBuilder()
      .setLabel('Enabled')
      .setCheckboxComponent(new CheckboxBuilder().setCustomId('enabled').setDefault(Boolean(panel?.enabled ?? 1)))
  );
}

export function SupportTeamStringSelectMenu(
  supportTeams: (SupportTeam | DatabaseSupportTeam)[],
  supportTeam?: BaseDatabaseItem['id']
): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder().setOptions(
    supportTeams.map((team) =>
      new StringSelectMenuOptionBuilder()
        .setLabel(team.name)
        .setValue(team.id)
        .setDefault(supportTeam === team.id)
    )
  );
}

export function SupportTeamPanelModal(
  supportTeams: (SupportTeam | DatabaseSupportTeam)[],
  panel?: Panel | DatabasePanel
) {
  if (supportTeams.length === 0) {
    throw new PolyHelperError(
      "There aren't any support teams. Please create one before trying to assign a support team"
    );
  }
  return new ModalBuilder().addLabelComponents(
    new LabelBuilder().setLabel('Support Team').setStringSelectMenuComponent(
      SupportTeamStringSelectMenu(supportTeams, panel?.supportTeamId ?? undefined)
        .setCustomId('supportTeamId')
        .setMinValues(1)
        .setMaxValues(1)
    ),
    new LabelBuilder()
      .setLabel('Ping Support Team On Open')
      .setCheckboxComponent(
        new CheckboxBuilder()
          .setCustomId('pingSupportTeamOnOpen')
          .setDefault(Boolean(panel?.pingSupportTeamOnOpen ?? 1))
      )
  );
}

export function ButtonOptionsPanelModal(panel?: Panel | DatabasePanel) {
  return new ModalBuilder().addLabelComponents(
    new LabelBuilder().setLabel('Label').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('buttonLabel')
        .setStyle(TextInputStyle.Short)
        .setValue(panel?.buttonLabel ?? '')
        .setRequired(true)
    ),
    new LabelBuilder().setLabel('Emoji (emoji id)').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('buttonEmoji')
        .setStyle(TextInputStyle.Short)
        .setValue(panel?.buttonEmoji ?? '')
        .setRequired(false)
    ),
    new LabelBuilder().setLabel('Style').setRadioGroupComponent(
      new RadioGroupBuilder().setCustomId('buttonStyle').setOptions(
        new RadioGroupOptionBuilder()
          .setLabel('Primary')
          .setValue('1')
          .setDefault(panel === undefined ? false : panel.buttonStyle === 1),
        new RadioGroupOptionBuilder()
          .setLabel('Secondary')
          .setValue('2')
          .setDefault(panel === undefined ? true : panel.buttonStyle === 2),
        new RadioGroupOptionBuilder()
          .setLabel('Success')
          .setValue('3')
          .setDefault(panel === undefined ? false : panel.buttonStyle === 3),
        new RadioGroupOptionBuilder()
          .setLabel('Danger')
          .setValue('4')
          .setDefault(panel === undefined ? false : panel.buttonStyle === 4)
      )
    )
  );
}

export function TicketOpenOptionsPanelModal(panel?: Panel | DatabasePanel) {
  return new ModalBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        [
          '## Variables',
          '',
          "- `{panelName}` - Ticket Panel's name",
          "- `{mention}` - Ticket Owner's mention",
          "- `{username}` - Ticket Owner's username",
          "- `{id}` - Ticket Owner's id"
        ].join('\n')
      )
    )
    .addLabelComponents(
      new LabelBuilder().setLabel('Starting Message Content').setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('openingMessageContent')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setValue(panel?.openingMessageContent ?? '{mention}')
      ),
      new LabelBuilder().setLabel('Starting Embed Title').setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('openingMessageTitle')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setValue(panel?.openingMessageTitle ?? '{panelName}')
      ),
      new LabelBuilder().setLabel('Starting Embed Description').setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('openingMessage')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setValue(panel?.openingMessage ?? '{panelName}')
      ),
      new LabelBuilder()
        .setLabel('Ping Support Team On Open')
        .setCheckboxComponent(
          new CheckboxBuilder()
            .setCustomId('pingSupportTeamOnOpen')
            .setDefault(Boolean(panel?.pingSupportTeamOnOpen ?? 1))
        )
    );
}

export function MiscPanelModal(panel?: Panel | DatabasePanel) {
  return new ModalBuilder().addLabelComponents(
    new LabelBuilder().setLabel('Max Open Tickets Open Simultaneously').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('maxOpenTickets')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setValue(String(panel?.maxOpenTickets ?? 1))
    ),
    new LabelBuilder().setLabel('Required role to open').setRoleSelectMenuComponent(
      new RoleSelectMenuBuilder()
        .setCustomId('requiredOpeningRoleId')
        .setMinValues(0)
        .setMaxValues(1)
        .setRequired(false)
        .setDefaultRoles(...(panel?.requiredOpeningRoleId ? [panel.requiredOpeningRoleId] : []))
    ),
    new LabelBuilder()
      .setLabel('Should Log Ticket Opening')
      .setCheckboxComponent(
        new CheckboxBuilder()
          .setCustomId('shouldLogTicketOpening')
          .setDefault(Boolean(panel?.shouldLogTicketOpening ?? 1))
      ),
    new LabelBuilder()
      .setLabel('Should Do Inactivity Pings')
      .setCheckboxComponent(
        new CheckboxBuilder()
          .setCustomId('shouldDoInactivityPings')
          .setDefault(Boolean(panel?.shouldDoInactivityPings ?? 1))
      ),
    new LabelBuilder()
      .setLabel('Enabled')
      .setCheckboxComponent(new CheckboxBuilder().setCustomId('enabled').setDefault(Boolean(panel?.enabled ?? 1)))
  );
}

export function CloseRequestButtons(id: BaseDatabaseItem['id'], disabled: boolean = false): ButtonBuilder[] {
  return [
    new ButtonBuilder()
      .setLabel('Accept & Close')
      .setCustomId(`closeRequest:accept:${id}`)
      .setEmoji('☑️')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled || id === 'UNKNOWN'),
    new ButtonBuilder()
      .setLabel('Deny & Keep Open')
      .setCustomId(`closeRequest:deny:${id}`)
      .setEmoji('❌')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled || id === 'UNKNOWN')
  ];
}

export function SupportTeamModal(supportTeam?: SupportTeam | DatabaseSupportTeam): ModalBuilder {
  return new ModalBuilder().addLabelComponents(
    new LabelBuilder().setLabel('name').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('name')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setValue(supportTeam?.name ?? '')
    ),
    new LabelBuilder().setLabel('support role').setRoleSelectMenuComponent(
      new RoleSelectMenuBuilder()
        .setCustomId('supportRole')
        .setMinValues(1)
        .setMaxValues(1)
        .setRequired(true)
        .setDefaultRoles(...(supportTeam?.supportRole ? [supportTeam.supportRole] : []))
    ),
    new LabelBuilder().setLabel('new ticket ping role').setRoleSelectMenuComponent(
      new RoleSelectMenuBuilder()
        .setCustomId('newTicketPingRole')
        .setMinValues(1)
        .setMaxValues(1)
        .setRequired(true)
        .setDefaultRoles(...(supportTeam?.newTicketPingRole ? [supportTeam.newTicketPingRole] : []))
    ),
    new LabelBuilder().setLabel('ticket inactivity ping role').setRoleSelectMenuComponent(
      new RoleSelectMenuBuilder()
        .setCustomId('inactivityTicketPingRole')
        .setMinValues(1)
        .setMaxValues(1)
        .setRequired(true)
        .setDefaultRoles(...(supportTeam?.inactivityTicketPingRole ? [supportTeam.inactivityTicketPingRole] : []))
    ),
    new LabelBuilder()
      .setLabel('Additional roles to add')
      .setRoleSelectMenuComponent(
        new RoleSelectMenuBuilder().setCustomId('additionalRoles').setMinValues(0).setMaxValues(5).setRequired(false)
      )
  );
}

export function PanelStringSelectMenu(
  panels: (Panel | DatabasePanel)[],
  currentPanel?: BaseDatabaseItem['id'],
  maxOptions: number = 25
): StringSelectMenuBuilder {
  const visiblePanels = panels.slice(0, maxOptions);
  const selectedPanel = currentPanel ? panels.find((panel) => panel.id === currentPanel) : undefined;
  if (selectedPanel && !visiblePanels.some((panel) => panel.id === selectedPanel.id) && maxOptions > 0) {
    visiblePanels[maxOptions - 1] = selectedPanel;
  }

  return new StringSelectMenuBuilder().setDisabled(visiblePanels.length === 0).setOptions(
    visiblePanels.length === 0
      ? [new StringSelectMenuOptionBuilder().setLabel('No Panels found').setValue('nothing')]
      : visiblePanels.map((panel) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(panel.name)
            .setValue(panel.id)
            .setDefault(currentPanel === panel.id)
        )
  );
}

export function GithubReposStringSelectMenu(
  repos: MinimalRepository[],
  current?: MinimalRepository['name'],
  maxOptions: number = 25
): StringSelectMenuBuilder {
  const availableRepos = repos
    .filter((repo) => !repo.archived && !repo.fork)
    .sort((a, b) => new Date(b.pushed_at).getTime() - new Date(a.pushed_at).getTime());
  const visibleRepos = availableRepos.slice(0, maxOptions);
  const currentRepo = current ? availableRepos.find((repo) => repo.name === current) : undefined;
  if (currentRepo && !visibleRepos.some((repo) => repo.name === currentRepo.name) && maxOptions > 0) {
    visibleRepos[maxOptions - 1] = currentRepo;
  }

  return new StringSelectMenuBuilder().setDisabled(visibleRepos.length === 0).setOptions(
    visibleRepos.length === 0
      ? [new StringSelectMenuOptionBuilder().setLabel('No Repos found').setValue('nothing')]
      : visibleRepos.map((repo) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(repo.name)
            .setValue(repo.name)
            .setDefault(repo.name === current)
        )
  );
}

export function createStringFilter(
  customId: string,
  placeholder: string,
  options: { label: string; value: string; selected?: boolean }[]
): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .setMinValues(1)
      .setMaxValues(1)
      .setOptions(
        options.map(({ label, value, selected }) =>
          new StringSelectMenuOptionBuilder().setLabel(label).setValue(value).setDefault(selected)
        )
      )
  );
}

export function createBooleanFilter(
  customId: string,
  placeholder: string,
  value: boolean | undefined,
  labels: { true: string; false: string; unspecified: string }
): ActionRowBuilder<StringSelectMenuBuilder> {
  return createStringFilter(customId, placeholder, [
    { label: labels.unspecified, value: 'any', selected: value === undefined },
    { label: labels.true, value: 'true', selected: value === true },
    { label: labels.false, value: 'false', selected: value === false }
  ]);
}

export function getSearchContainer(
  search: TicketSearch,
  panels: (Panel | DatabasePanel)[],
  project: Project | undefined,
  searchId: string
): PatchedContainerBuilder {
  return new PatchedContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '## Ticket Search Filters\nChoose filters, then select **Apply Filters** to run the search.'
      )
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Panel'))
    .addActionRowComponents(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        PanelStringSelectMenu(panels, search.panelId, 24)
          .setCustomId(`ticketSearchFilterSelect:${searchId}:panelId`)
          .setPlaceholder('Panel')
          .setMinValues(1)
          .setMaxValues(1)
          .addOptions(
            new StringSelectMenuOptionBuilder()
              .setLabel('Any Panel')
              .setValue('__any__')
              .setDefault(search.panelId === undefined)
          )
      )
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Ticket Owner'))
    .addActionRowComponents(
      new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId(`ticketSearchFilterUser:${searchId}:owner`)
          .setPlaceholder('Owner')
          .setDefaultUsers(search.owner !== undefined ? [search.owner] : [])
          .setMaxValues(1)
          .setMinValues(0)
      )
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Tagged Project'))
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`\`\`\`\n${project?.name ?? 'Any'}\n\`\`\``))
        .setButtonAccessory(
          new ButtonBuilder()
            .setStyle(ButtonStyle.Secondary)
            .setLabel('Change')
            .setCustomId(`ticketSearchFilterTaggedProject:${searchId}`)
        )
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Pin State'))
    .addActionRowComponents(
      createBooleanFilter(`ticketSearchFilterSelect:${searchId}:pinned`, 'Pin State', search.pinned, {
        true: 'Pinned',
        false: 'Unpinned',
        unspecified: 'Unspecified'
      })
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Ticket State'))
    .addActionRowComponents(
      createBooleanFilter(`ticketSearchFilterSelect:${searchId}:closed`, 'Ticket State', search.closed, {
        true: 'Closed',
        false: 'Open',
        unspecified: 'Unspecified'
      })
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Closed By'))
    .addActionRowComponents(
      new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId(`ticketSearchFilterUser:${searchId}:closedBy`)
          .setPlaceholder('Closed By')
          .setDefaultUsers(search.closedBy !== undefined ? [search.closedBy] : [])
          .setMaxValues(1)
          .setMinValues(0)
      )
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Sort'))
    .addActionRowComponents(
      createStringFilter(`ticketSearchFilterSelect:${searchId}:sort`, 'Sort', [
        { label: 'Unspecified', value: 'any', selected: search.sort === undefined },
        { label: 'None', value: 'None', selected: search.sort === 'None' },
        { label: 'Last Updated', value: 'LastUpdated', selected: search.sort === 'LastUpdated' },
        { label: 'Opening Timestamp', value: 'OpeningTimestamp', selected: search.sort === 'OpeningTimestamp' },
        {
          label: 'Last Message Timestamp',
          value: 'LastMessageTimestamp',
          selected: search.sort === 'LastMessageTimestamp'
        }
      ])
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Sort Direction'))
    .addActionRowComponents(
      createStringFilter(`ticketSearchFilterSelect:${searchId}:sortDirection`, 'Sort Direction', [
        { label: 'Unspecified', value: 'any', selected: search.sortDirection === undefined },
        { label: 'Ascending', value: 'ASC', selected: search.sortDirection === 'ASC' },
        { label: 'Descending', value: 'DESC', selected: search.sortDirection === 'DESC' }
      ])
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Has Auto Close'))
    .addActionRowComponents(
      createBooleanFilter(`ticketSearchFilterSelect:${searchId}:hasAutoClose`, 'Has Auto Close', search.hasAutoClose, {
        true: 'True',
        false: 'False',
        unspecified: 'Unspecified'
      })
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Has Message From Owner'))
    .addActionRowComponents(
      createBooleanFilter(
        `ticketSearchFilterSelect:${searchId}:hasMessageFromOwner`,
        'Has Message From Owner',
        search.hasMessageFromOwner,
        { true: 'True', false: 'False', unspecified: 'Unspecified' }
      )
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('Has Message From Support'))
    .addActionRowComponents(
      createBooleanFilter(
        `ticketSearchFilterSelect:${searchId}:hasMessageFromSupport`,
        'Has Message From Support',
        search.hasMessageFromSupport,
        { true: 'True', false: 'False', unspecified: 'Unspecified' }
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`ticketSearchApply:${searchId}`)
          .setLabel('Apply Filters')
          .setStyle(ButtonStyle.Primary)
      )
    );
}

export function TicketSearchResults(
  tickets: Ticket[],
  search: TicketSearch,
  project: Project | undefined = undefined
): NonNullable<BaseMessageOptions['components']> {
  const searchId = crypto.randomUUID();
  Application.cache.set<TicketSearch>(`ticket:search:${searchId}`, search);

  const filters = [
    search.pinned !== undefined && `**Pin State:** ${search.pinned ? 'Pinned' : 'Unpinned'}`,
    search.closed !== undefined && `**State:** ${search.closed ? 'Closed' : 'Open'}`,
    search.inactivitySilenced !== undefined &&
      `**Inactivity State:** ${search.inactivitySilenced ? 'Silenced' : 'Unsilenced'}`,
    search.taggedProjectId && project && `**Tagged Project:** \`${project.name}\``,
    search.panelId && `**Panel Id:** \`${search.panelId}\``,
    search.owner && `**Owner:** <@${search.owner}> (${search.owner})`,
    search.closedBy && `**Closed By:** <@${search.closedBy}> (${search.closedBy})`,
    search.sort && `**Sort:** \`${search.sort}\``,
    search.sortDirection && `**Sort Direction:** \`${search.sortDirection}\``,
    search.hasAutoClose !== undefined && `**Has Auto Close:** \`${search.hasAutoClose ? 'True' : 'False'}\``,
    search.hasMessageFromOwner !== undefined &&
      `**Has Message From Owner:** \`${search.hasMessageFromOwner ? 'True' : 'False'}\``,
    search.hasMessageFromSupport !== undefined &&
      `**Has Message From Support:** \`${search.hasMessageFromSupport ? 'True' : 'False'}\``
  ].filter((filter): filter is string => Boolean(filter));

  return [
    new PatchedContainerBuilder().addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        ['## Ticket Search', `Found **${tickets.length} ticket(s)** with the following filter(s)`, ...filters].join(
          '\n'
        )
      )
    ),
    new ActionRowBuilder<StringSelectMenuBuilder>().setComponents(
      new StringSelectMenuBuilder()
        .setCustomId('ticketsSearch')
        .setPlaceholder(tickets.length === 0 ? 'No tickets found' : 'Select a ticket to view more')
        .setDisabled(tickets.length === 0)
        .setOptions(
          tickets.length === 0
            ? [new StringSelectMenuOptionBuilder().setLabel('No tickets found').setValue('nothing')]
            : tickets.map((ticket) =>
                new StringSelectMenuOptionBuilder()
                  .setLabel(`${ticket.name} - ${new Date(ticket.lastUpdated).toISOString().split('T')[0]}`)
                  .setValue(ticket.id)
              )
        )
    ),
    new ActionRowBuilder<ButtonBuilder>().setComponents(
      new ButtonBuilder()
        .setCustomId(`ticketSearchFilter:${searchId}`)
        .setLabel('Edit Filters')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('joinTickets')
        .setLabel('Join Found Ticket Threads')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(tickets.length === 0),
      new ButtonBuilder()
        .setCustomId('viewTicketsFlat')
        .setLabel('View Flat')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(tickets.length === 0)
    )
  ];
}

export function ProjectModal(project?: Project | DatabaseProject): ModalBuilder {
  return new ModalBuilder().addLabelComponents(
    new LabelBuilder().setLabel('name').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('name')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setValue(project?.name ?? '')
    ),
    new LabelBuilder().setLabel('source code url').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('sourceUrl')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setValue(project?.sourceUrl ?? '')
    ),
    new LabelBuilder().setLabel('modrinth id').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('modrinthId')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setValue(project?.modrinthId ?? '')
    ),
    new LabelBuilder().setLabel('notes').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('notes')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setValue(project?.notes ?? '')
    )
  );
}

export function CreateIssueModal(description?: string): ModalBuilder {
  return new ModalBuilder()
    .setTitle('Create Issue')
    .setCustomId('createIssue')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('project')
        .setTextInputComponent(
          new TextInputBuilder().setCustomId('project').setStyle(TextInputStyle.Short).setRequired(true)
        ),
      new LabelBuilder()
        .setLabel('title')
        .setTextInputComponent(
          new TextInputBuilder().setCustomId('title').setStyle(TextInputStyle.Short).setRequired(true)
        ),
      new LabelBuilder().setLabel('description').setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('description')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
          .setValue(description ?? '')
      )
    );
}

export function PanelGroupModal(panel?: PanelGroup | DatabasePanelGroup) {
  return new ModalBuilder().addLabelComponents(
    new LabelBuilder().setLabel('Panel Group Name').setTextInputComponent(
      new TextInputBuilder()
        .setCustomId('name')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setValue(panel?.name ?? '')
    ),
    new LabelBuilder().setLabel('channel').setChannelSelectMenuComponent(
      new ChannelSelectMenuBuilder()
        .setCustomId('channelId')
        .setMinValues(1)
        .setMaxValues(1)
        .setRequired(true)
        .setChannelTypes(ChannelType.GuildText)
        .setDefaultChannels(panel ? [panel.channelId] : [])
    )
  );
}

export function RefreshDataButton(type: DatabaseItemName, id: BaseDatabaseItem['id']): ButtonBuilder {
  return new ButtonBuilder()
    .setStyle(ButtonStyle.Secondary)
    .setLabel('Refresh')
    .setCustomId(`refreshData:${type}:${id}`);
}

export function ViewJSONButton(type: DatabaseItemName, id: BaseDatabaseItem['id']): ButtonBuilder {
  return new ButtonBuilder()
    .setStyle(ButtonStyle.Secondary)
    .setLabel('View JSON')
    .setCustomId(`viewJSON:${type}:${id}`);
}

export function ViewDataButton(type: DatabaseItemName, id: BaseDatabaseItem['id']): ButtonBuilder {
  return new ButtonBuilder()
    .setStyle(ButtonStyle.Secondary)
    .setLabel(`View ${titleCaseFromCamel(type)}`)
    .setCustomId(`viewData:${type}:${id}`);
}
