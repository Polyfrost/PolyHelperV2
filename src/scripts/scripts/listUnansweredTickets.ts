import BaseScript from '../private/BaseScript.ts';
import EmbedHelper from '../../discord/private/EmbedHelper.ts';
import IntervalScriptMetadataSchedule from '../private/metadata/schedule/IntervalScriptMetadataSchedule.ts';
import ScriptMetadata from '../private/metadata/ScriptMetadata.ts';
import { ActionRowBuilder, type BaseMessageOptions, ButtonBuilder, ButtonStyle, PermissionFlagsBits } from 'discord.js';
import { getMessageSender } from '../../utils/discordUtils.ts';
import { toError } from '../../utils/miscUtils.ts';
import type Ticket from '../../database/private/Ticket.ts';

const Title = 'Tickets With No Staff Response' as const;
const MaxPages = 15 as const;
const MaxLinesPerPage = 40 as const;
const PanelGroupId = '4dde91c5-90a3-4b76-9bc8-d1f3dd3e1a47' as const;

class ListUnansweredTicketsScript extends BaseScript {
  private readonly checkedHistory = new Set<string>();
  override readonly metadata = new ScriptMetadata('listUnansweredTickets').setSchedule(
    new IntervalScriptMetadataSchedule('1m')
  );

  override async execute() {
    const { config, database, discord } = this.scripts.application;
    if (config.discord.channels.unansweredTickets === null) return;
    const tickets: Ticket[] = [];
    for (const ticket of database.getTickets({
      closed: false,
      hasMessageFromSupport: false,
      sort: 'OpeningTimestamp',
      sortDirection: 'ASC'
    })) {
      if (ticket.panel.group.id !== PanelGroupId) continue;
      if (database.getCloseRequestByTicketId(ticket.id)) continue;
      try {
        const parent = await ticket.panel.group.getChannel();
        if (!parent.permissionsFor(config.discord.roles.support)?.has(PermissionFlagsBits.ViewChannel)) continue;
        if (await this.hasSupportInHistory(ticket)) continue;
        tickets.push(ticket);
      } catch (error) {
        tickets.push(ticket);
        this.scripts.application.logError(toError(error), [
          { name: 'Script Id', value: this.metadata.id, format: 'Block' },
          { name: 'Ticket Id', value: ticket.id, format: 'Block' }
        ]);
      }
    }

    const pages: string[] = [''];
    let pageLines = 0;
    for (const [index, ticket] of tickets.entries()) {
      const opened = Math.floor(ticket.openingTimestamp / 1000);
      const panelName = database.getPanel(ticket.panelId)?.name ?? 'Unknown panel';
      const line = `- <#${ticket.threadId}> - ${panelName} - opened <t:${opened}:R>\n`;
      const more = `...and ${tickets.length - index} more`;
      const page = pages.length - 1;
      if (
        pageLines < MaxLinesPerPage &&
        (pages[page] ?? '').length + line.length + more.length <= EmbedHelper.embedDescriptionLimit
      ) {
        pages[page] += line;
        pageLines++;
      } else if (pages.length < MaxPages) {
        pages.push(line);
        pageLines = 1;
      } else {
        pages[page] += more;
        break;
      }
    }

    const embeds = pages.map((page, index) =>
      new EmbedHelper()
        .setTitle(`${Title} (${tickets.length})${pages.length > 1 ? ` - Page ${index + 1}/${pages.length}` : ''}`)
        .setColor(tickets.length === 0 ? 'Green' : 'Yellow')
        .setDescription(page || 'Every open ticket has a staff response.')
    );

    const channel = await discord.getChannel('unansweredTickets');
    const existing = (await channel.messages.fetch({ limit: 100 }))
      .filter((message) => message.author.id === channel.client.user.id && message.embeds[0]?.title?.startsWith(Title))
      .sort((a, b) => a.createdTimestamp - b.createdTimestamp);
    const firstMessage = existing.first();
    for (const [index, embed] of embeds.entries()) {
      const message = existing.at(index);
      const isLast = index === embeds.length - 1;
      const messageOptions: BaseMessageOptions = {
        content: '',
        embeds: [embed],
        components:
          isLast && firstMessage
            ? [
                new ActionRowBuilder<ButtonBuilder>().addComponents(
                  new ButtonBuilder().setLabel('Jump To Top').setURL(firstMessage.url).setStyle(ButtonStyle.Link)
                )
              ]
            : []
      };
      if (message) await message.edit(messageOptions);
      else await channel.send(messageOptions);
    }
    for (const message of [...existing.values()].slice(embeds.length)) await message.delete();
  }

  private async hasSupportInHistory(ticket: Ticket): Promise<boolean> {
    if (this.checkedHistory.has(ticket.id)) return false;
    const thread = await ticket.getThread();
    const messages = await thread.messages.fetch({ limit: 100 });
    for (const message of messages.values()) {
      const sender = getMessageSender(message);
      if (!sender || message.system || sender.id === ticket.owner) continue;
      const member = await thread.guild.members.fetch(sender.id).catch(() => null);
      if (!(await ticket.isStaffMember(member))) continue;
      const current = this.scripts.application.database.getTicket(ticket.id);
      if (current) this.scripts.application.database.updateTicket({ ...current.toJSON(), hasMessageFromSupport: 1 });
      return true;
    }
    this.checkedHistory.add(ticket.id);
    return false;
  }
}

export default ListUnansweredTicketsScript;
