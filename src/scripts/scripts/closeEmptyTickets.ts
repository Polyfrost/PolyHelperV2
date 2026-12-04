import BaseScript from '../private/BaseScript.ts';
import IntervalScriptMetadataSchedule from '../private/metadata/schedule/IntervalScriptMetadataSchedule.ts';
import PolyHelperError from '../../private/error.ts';
import ScriptMetadata from '../private/metadata/ScriptMetadata.ts';
import ms from 'ms';
import prettyMilliseconds from 'pretty-ms';
import { toError } from '../../utils/miscUtils.ts';

class CloseEmptyTicketsScript extends BaseScript {
  private readonly expirationThreshold = ms('12h');
  override readonly metadata = new ScriptMetadata('closeEmptyTickets').setSchedule(
    new IntervalScriptMetadataSchedule('5m')
  );

  override async execute() {
    if (!this.scripts.application.discord.isClientOnline()) {
      throw new PolyHelperError("The discord bot doesn't seam to be online? Please restart the application");
    }
    const expirationDate = Date.now() - this.expirationThreshold;
    const tickets = this.scripts.application.database.getTickets({
      closed: false,
      pinned: false,
      hasAutoClose: false,
      hasMessageFromOwner: false
    });
    for (const ticket of tickets) {
      if (ticket.lastUpdated >= expirationDate) continue;
      try {
        await ticket.close({
          reason: `No message from user after ${prettyMilliseconds(this.expirationThreshold)}. Auto-closing...`,
          executor: this.scripts.application.discord.client.user
        });
      } catch (error) {
        this.scripts.application.logError(toError(error), [
          { name: 'Script Id', value: this.metadata.id, format: 'Block' },
          { name: 'Ticket Id', value: ticket.id, format: 'Block' }
        ]);
      }
    }
  }
}

export default CloseEmptyTicketsScript;
