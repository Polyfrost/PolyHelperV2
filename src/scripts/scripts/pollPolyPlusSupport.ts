import BaseScript from '../private/BaseScript.ts';
import IntervalScriptMetadataSchedule from '../private/metadata/schedule/IntervalScriptMetadataSchedule.ts';
import ScriptMetadata from '../private/metadata/ScriptMetadata.ts';
import { DiscordAPIError } from 'discord.js';
import { toError } from '../../utils/miscUtils.ts';

const CursorKey = 'ModmailPolyPlusCursor';
const SkipAfterMs = 10 * 60 * 1000;

class PollPolyPlusSupportScript extends BaseScript {
  override readonly metadata = new ScriptMetadata('pollPolyPlusSupport').setSchedule(
    new IntervalScriptMetadataSchedule('5s')
  );
  private failing = { id: 0, since: 0 };

  override async execute(signal: AbortSignal) {
    const { database, modmail, discord } = this.scripts.application;
    if (!modmail.enabled || !modmail.polyplus.enabled || !discord.isClientOnline()) return;
    const cursor = Number(database.getMetadataEntry(CursorKey)?.value ?? 0);
    for (const message of await modmail.polyplus.getMessages(cursor)) {
      if (signal.aborted) return;
      try {
        await modmail.onPolyPlusMessage(message);
      } catch (error) {
        const first = this.failing.id !== message.id;
        if (first) this.failing = { id: message.id, since: Date.now() };
        const skip = error instanceof DiscordAPIError && Date.now() - this.failing.since >= SkipAfterMs;
        if (first || skip) {
          this.scripts.application.logError(toError(error), [
            { name: 'Script Id', value: this.metadata.id, format: 'Block' },
            { name: 'PolyPlus message', value: String(message.id), format: 'Block' },
            { name: 'Action', value: skip ? 'Skipped' : 'Retrying', format: 'Block' }
          ]);
        }
        /*
         * Discord rejecting a message (e.g. its thread was deleted) can't fix itself, so skip it after a while rather than
         * block the queue. Anything else, like a Discord outage, retries until it goes through.
         */
        if (!skip) return;
      }
      database.setMetadataEntry({ key: CursorKey, value: String(message.id) });
    }
  }
}

export default PollPolyPlusSupportScript;
