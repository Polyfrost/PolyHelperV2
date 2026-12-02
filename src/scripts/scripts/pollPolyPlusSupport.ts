import BaseScript from '../private/BaseScript.ts';
import IntervalScriptMetadataSchedule from '../private/metadata/schedule/IntervalScriptMetadataSchedule.ts';
import ScriptMetadata from '../private/metadata/ScriptMetadata.ts';
import { toError } from '../../utils/miscUtils.ts';

const CursorKey = 'ModmailPolyPlusCursor';
const MaxAttempts = 5;

class PollPolyPlusSupportScript extends BaseScript {
  override readonly metadata = new ScriptMetadata('pollPolyPlusSupport').setSchedule(
    new IntervalScriptMetadataSchedule('5s')
  );
  private failing = { id: 0, attempts: 0 };

  override async execute(signal: AbortSignal) {
    const { database, modmail, discord } = this.scripts.application;
    if (!modmail.enabled || !modmail.polyplus.enabled || !discord.isClientOnline()) return;
    const cursor = Number(database.getMetadataEntry(CursorKey)?.value ?? 0);
    for (const message of await modmail.polyplus.getMessages(cursor)) {
      if (signal.aborted) return;
      try {
        await modmail.onPolyPlusMessage(message);
      } catch (error) {
        const attempts = this.failing.id === message.id ? this.failing.attempts + 1 : 1;
        this.failing = { id: message.id, attempts };
        this.scripts.application.logError(toError(error), [
          { name: 'Script Id', value: this.metadata.id, format: 'Block' },
          { name: 'PolyPlus message', value: String(message.id), format: 'Block' },
          { name: 'Attempt', value: `${attempts}/${MaxAttempts}`, format: 'Block' }
        ]);
        // Retried on the next run, then skipped so one bad message can't block the queue.
        if (attempts < MaxAttempts) return;
      }
      database.setMetadataEntry({ key: CursorKey, value: String(message.id) });
    }
  }
}

export default PollPolyPlusSupportScript;
