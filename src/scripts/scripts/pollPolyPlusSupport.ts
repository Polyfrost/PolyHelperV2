import BaseScript from '../private/BaseScript.ts';
import IntervalScriptMetadataSchedule from '../private/metadata/schedule/IntervalScriptMetadataSchedule.ts';
import ScriptMetadata from '../private/metadata/ScriptMetadata.ts';
import { toError } from '../../utils/miscUtils.ts';

const CursorKey = 'ModmailPolyPlusCursor';
/** `<message id>:<failed attempts>` of the message blocking the cursor. */
const FailingKey = 'ModmailPolyPlusFailing';
const LogEvery = 12;
/** About 5 minutes at the 5s interval. The cursor is global, so one broken ticket must not block every other one. */
const MaxAttempts = 60;

class PollPolyPlusSupportScript extends BaseScript {
  override readonly metadata = new ScriptMetadata('pollPolyPlusSupport').setSchedule(
    new IntervalScriptMetadataSchedule('5s')
  );

  override async execute(signal: AbortSignal) {
    const { application } = this.scripts;
    const { database, modmail, discord } = application;
    if (!modmail.enabled || !modmail.polyplus.enabled || !discord.isClientOnline()) return;
    const cursor = Number(database.getMetadataEntry(CursorKey)?.value ?? 0);
    for (const message of await modmail.polyplus.getMessages(cursor)) {
      if (signal.aborted) return;
      try {
        await modmail.onPolyPlusMessage(message);
      } catch (error) {
        const [failingId, failed = 0] = (database.getMetadataEntry(FailingKey)?.value ?? '').split(':').map(Number);
        const attempts = failingId === message.id ? failed + 1 : 1;
        const skip = attempts >= MaxAttempts;
        if (skip || attempts % LogEvery === 1) {
          application.logError(toError(error), [
            { name: 'Script Id', value: this.metadata.id, format: 'Block' },
            { name: 'PolyPlus message', value: String(message.id), format: 'Block' },
            {
              name: skip ? 'Skipped after attempts' : 'Polling stuck, attempts',
              value: String(attempts),
              format: 'Block'
            }
          ]);
        }
        if (!skip) {
          database.setMetadataEntry({ key: FailingKey, value: `${message.id}:${attempts}` });
          return;
        }
        await modmail.polyplus
          .send(String(message.group_id), 'Could not reach the support team. Please send this again later.')
          .catch(() => null);
      }
      database.setMetadataEntry({ key: CursorKey, value: String(message.id) });
    }
  }
}

export default PollPolyPlusSupportScript;
