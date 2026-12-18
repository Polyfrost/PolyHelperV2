import BaseScript from '../private/BaseScript.ts';
import IntervalScriptMetadataSchedule from '../private/metadata/schedule/IntervalScriptMetadataSchedule.ts';
import ScriptMetadata from '../private/metadata/ScriptMetadata.ts';
import ms from 'ms';
import { getFreeThreadSlots } from '../../utils/discordUtils.ts';
import { toError } from '../../utils/miscUtils.ts';

class KeepTicketThreadsAliveScript extends BaseScript {
  private readonly nextCheckAt = new Map<string, number>();
  private readonly threadArchiveDelay = ms('5m');
  private readonly unarchivedAt = new Map<string, number>();
  private readonly unarchiveCooldown = ms('1d');
  override readonly metadata = new ScriptMetadata('keepTicketThreadsAlive').setSchedule(
    new IntervalScriptMetadataSchedule('1m')
  );

  override async execute() {
    const openTickets = this.scripts.application.database.getTickets({
      closed: false,
      sort: 'LastMessageTimestamp',
      sortDirection: 'DESC'
    });
    let freeThreads: number | undefined;

    for (const ticket of openTickets) {
      try {
        const thread = await ticket.getThread();
        if (thread.archived) {
          if (Date.now() - (this.unarchivedAt.get(thread.id) ?? 0) < this.unarchiveCooldown) continue;
          freeThreads ??= await getFreeThreadSlots(thread.guild);
          if (freeThreads <= 0) continue;
          if (this.scripts.application.database.getTicket(ticket.id)?.closed !== false) continue;
          await ticket.refreshThread();
          this.unarchivedAt.set(thread.id, Date.now());
          freeThreads--;
          continue;
        }
        const nextCheckAt = this.nextCheckAt.get(thread.id);
        if (nextCheckAt !== undefined && nextCheckAt > Date.now()) continue;
        const nextDuration = await ticket.refreshThread();
        if (nextDuration === undefined) continue;
        this.nextCheckAt.set(thread.id, Date.now() + ms(`${nextDuration}m`) - this.threadArchiveDelay);
      } catch (error) {
        this.scripts.application.logError(toError(error), [
          { name: 'Script Id', value: this.metadata.id, format: 'Block' },
          { name: 'Ticket Id', value: ticket.id, format: 'Block' }
        ]);
      }
    }
  }
}

export default KeepTicketThreadsAliveScript;
