import BaseScript from '../private/BaseScript.ts';
import IntervalScriptMetadataSchedule from '../private/metadata/schedule/IntervalScriptMetadataSchedule.ts';
import PolyHelperError from '../../private/error.ts';
import ScriptMetadata from '../private/metadata/ScriptMetadata.ts';
import prettyMilliseconds from 'pretty-ms';
import { SnowflakeUtil } from 'discord.js';
import { TicketInactivityCloseDelay, TicketInactivityCloseWarning } from '../../private/constants.ts';
import { getFreeThreadSlots, getMessageSender, isSupportMember, sendMessageToUser } from '../../utils/discordUtils.ts';
import { toError } from '../../utils/miscUtils.ts';
import type Ticket from '../../database/private/Ticket.ts';

class CloseInactiveTicketsScript extends BaseScript {
  private readonly maxWarningsPerRun = 50;
  private readonly warnedNotices = new Set<string>();
  override readonly metadata = new ScriptMetadata('closeInactiveTickets').setSchedule(
    new IntervalScriptMetadataSchedule('1h')
  );

  private getEligibleTicket(id: string): Ticket | null {
    const ticket = this.scripts.application.database.getTicket(id);
    if (!ticket || ticket.closed || ticket.pinned || ticket.inactivitySilenced) return null;
    return ticket.panel.shouldDoInactivityPings ? ticket : null;
  }

  private async hasWarning(ticket: Ticket, noticeId: string): Promise<boolean> {
    if (this.warnedNotices.has(noticeId)) return true;
    const notice = await ticket.getInactivityMessage();
    if (!notice?.content.includes(TicketInactivityCloseWarning)) return false;
    this.warnedNotices.add(noticeId);
    return true;
  }

  private async isWaitingOnUser(ticket: Ticket, noticeTimestamp: number): Promise<boolean> {
    const thread = await ticket.getThread();
    const messages = await thread.messages.fetch({ limit: 100 });
    const lastMessage = messages.find((message) => !message.system && getMessageSender(message));
    const sender = lastMessage && getMessageSender(lastMessage);
    if (!lastMessage || !sender || lastMessage.createdTimestamp > noticeTimestamp) return false;
    if (sender.id === ticket.owner) return false;
    const member = await thread.guild.members.fetch(sender.id).catch(() => null);
    return await isSupportMember(member);
  }

  override async execute(signal: AbortSignal) {
    const { database, discord } = this.scripts.application;
    if (!discord.isClientOnline()) {
      throw new PolyHelperError("The discord bot doesn't seem to be online? Please restart the application");
    }
    const tickets = database.getTickets({
      closed: false,
      pinned: false,
      inactivitySilenced: false,
      hasAutoClose: false
    });
    let warningsLeft = this.maxWarningsPerRun;
    for (const { id } of tickets) {
      if (signal.aborted) return;
      try {
        const ticket = this.getEligibleTicket(id);
        const noticeId = ticket?.inactivityNoticeId;
        if (!ticket || !noticeId) continue;

        const noticeTimestamp = SnowflakeUtil.timestampFrom(noticeId);
        if (!(await this.hasWarning(ticket, noticeId))) {
          if (warningsLeft <= 0 || !(await this.isWaitingOnUser(ticket, noticeTimestamp))) continue;
          const thread = await ticket.getThread();
          if (thread.archived && (await getFreeThreadSlots(thread.guild)) <= 0) continue;
          const current = this.getEligibleTicket(id);
          if (current?.inactivityNoticeId !== noticeId) continue;
          await current.sendInactivityNotice(false);
          warningsLeft--;
          continue;
        }

        if (Date.now() - noticeTimestamp < TicketInactivityCloseDelay) continue;
        if (!(await this.isWaitingOnUser(ticket, noticeTimestamp))) continue;
        const current = this.getEligibleTicket(id);
        if (current?.inactivityNoticeId !== noticeId) continue;
        const delay = prettyMilliseconds(TicketInactivityCloseDelay, { verbose: true });
        await current.close({
          reason: `No reply ${delay} after the inactivity message. Auto-closing...`,
          executor: discord.client.user
        });
        const thread = await current.getThread();
        await sendMessageToUser({
          user: await discord.client.users.fetch(current.owner),
          content: `Your ticket ${thread.url} was closed because we didn't get a reply for ${delay}. If you still need help, please open a new ticket.`
        });
      } catch (error) {
        this.scripts.application.logError(toError(error), [
          { name: 'Script Id', value: this.metadata.id, format: 'Block' },
          { name: 'Ticket Id', value: id, format: 'Block' }
        ]);
      }
    }
  }
}

export default CloseInactiveTicketsScript;
