import BaseMetadata from '../../../private/BaseMetadata.ts';
import EmptyScriptMetadataSchedule from './schedule/EmptyScriptMetadataSchedule.ts';
import type { ScriptSchedule } from '../../../types/scripts.ts';

class ScriptMetadata extends BaseMetadata {
  #enabled: boolean = true;
  #allowOverlap: boolean = false;
  #schedule: ScriptSchedule = new EmptyScriptMetadataSchedule();

  setEnabled(enabled: boolean): this {
    this.#enabled = enabled;
    return this;
  }

  get enabled(): boolean {
    return this.#enabled;
  }

  setAllowOverlap(allowOverlap: boolean): this {
    this.#allowOverlap = allowOverlap;
    return this;
  }

  get allowOverlap(): boolean {
    return this.#allowOverlap;
  }

  setSchedule(schedule: ScriptSchedule): this {
    this.#schedule = schedule;
    return this;
  }

  get schedule(): ScriptSchedule {
    return this.#schedule;
  }
}

export default ScriptMetadata;
