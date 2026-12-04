import BaseScript from '../private/BaseScript.ts';
import IntervalScriptMetadataSchedule from '../private/metadata/schedule/IntervalScriptMetadataSchedule.ts';
import ScriptMetadata from '../private/metadata/ScriptMetadata.ts';
import { toError } from '../../utils/miscUtils.ts';

const CursorKey = 'ModmailPolyPlusCursor';
const LogEvery = 12;

class PollPolyPlusSupportScript extends BaseScript {
  override readonly metadata = new ScriptMetadata('pollPolyPlusSupport').setSchedule(
    new IntervalScriptMetadataSchedule('5s')
  );
  private failingId = 0;
  private attempts = 0;

  override async execute(signal: AbortSignal) {
    const { database, modmail, discord } = this.scripts.application;
    if (!modmail.enabled || !modmail.polyplus.enabled || !discord.isClientOnline()) return;
    const cursor = Number(database.getMetadataEntry(CursorKey)?.value ?? 0);
    for (const message of await modmail.polyplus.getMessages(cursor)) {
      if (signal.aborted) return;
      try {
        await modmail.onPolyPlusMessage(message);
      } catch (error) {
        if (this.failingId !== message.id) {
          this.failingId = message.id;
          this.attempts = 0;
        }
        if (this.attempts++ % LogEvery === 0) {
          this.scripts.application.logError(toError(error), [
            { name: 'Script Id', value: this.metadata.id, format: 'Block' },
            { name: 'PolyPlus message', value: String(message.id), format: 'Block' },
            { name: 'Polling stuck, attempts', value: String(this.attempts), format: 'Block' }
          ]);
        }
        return;
      }
      database.setMetadataEntry({ key: CursorKey, value: String(message.id) });
    }
  }
}

export default PollPolyPlusSupportScript;
