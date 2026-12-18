import BaseScript from '../private/BaseScript.ts';
import IntervalScriptMetadataSchedule from '../private/metadata/schedule/IntervalScriptMetadataSchedule.ts';
import ScriptMetadata from '../private/metadata/ScriptMetadata.ts';
import ms from 'ms';
import { toError } from '../../utils/miscUtils.ts';

class TicketInactivityAlertsScript extends BaseScript {
  private readonly inactivityThreshold = ms('1d');
  override readonly metadata = new ScriptMetadata('ticketInactivityAlerts').setSchedule(
    new IntervalScriptMetadataSchedule('10m')
  );

  override async execute() {
    const now = Date.now();
    const tickets = this.scripts.application.database.getTickets({
      closed: false,
      pinned: false,
      inactivitySilenced: false,
      hasAutoClose: false,
      sort: 'LastMessageTimestamp',
      sortDirection: 'ASC'
    });
    for (const ticket of tickets) {
      try {
        if (!ticket.panel.shouldDoInactivityPings) continue;
        if (ticket.lastMessageTimestamp === null) {
          const lastMessage = await ticket.getLastMessageInTicket();
          this.scripts.application.database.updateTicket({
            ...ticket.toJSON(),
            lastMessageTimestamp: lastMessage?.createdTimestamp ?? null
          });
          continue;
        }
        if (now - ticket.lastMessageTimestamp < this.inactivityThreshold) continue;
        const inactivity = await ticket.getInactivityMessage();
        if (inactivity) continue;
        await ticket.sendInactivityNotice();
      } catch (error) {
        this.scripts.application.logError(toError(error), [
          { name: 'Script Id', value: this.metadata.id, format: 'Block' },
          { name: 'Ticket Id', value: ticket.id, format: 'Block' }
        ]);
      }
    }
  }
}

export default TicketInactivityAlertsScript;
