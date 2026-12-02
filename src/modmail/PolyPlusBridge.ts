import PolyHelperError from '../private/error.ts';
import type Application from '../Application.ts';
import type { PolyPlusSupportMessage } from '../types/modmail.ts';

/** Client for the PolyPlus backend's `/v1/support` bridge API. */
class PolyPlusBridge {
  private maxMessageLength?: number;
  constructor(private readonly application: Application) {}

  private get config() {
    return this.application.config.modmail.polyplus;
  }

  get enabled(): boolean {
    return this.application.config.modmail.enabled && this.config.enabled;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.config.apiUrl}/v1/support${path}`, {
      ...init,
      headers: {
        'Authorization': `Bearer ${this.config.bridgeToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'PolyHelper (github:Polyfrost/PolyHelperv2)'
      },
      signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) {
      throw new PolyHelperError(`PolyPlus support ${path} failed: ${response.status} ${await response.text()}`);
    }
    return (await response.json()) as T;
  }

  async getMaxMessageLength(): Promise<number> {
    this.maxMessageLength ??= (await this.request<{ max_message_length: number }>('/info')).max_message_length;
    return this.maxMessageLength;
  }

  async getMessages(after: number): Promise<PolyPlusSupportMessage[]> {
    const { messages } = await this.request<{ messages: PolyPlusSupportMessage[] }>(
      `/messages?after=${after}&limit=100`
    );
    return messages;
  }

  /**
   * Sends as the Minecraft account `asUuid` if the backend knows it, otherwise as the shared Support account. A repeat
   * with the same `idempotencyKey` (a UUID) in the same group returns the original instead of sending again.
   */
  async send(groupId: string, content: string, asUuid: string | null, idempotencyKey?: string): Promise<void> {
    await this.request(`/groups/${encodeURIComponent(groupId)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content, as_uuid: asUuid, idempotency_key: idempotencyKey })
    });
  }
}

export default PolyPlusBridge;
