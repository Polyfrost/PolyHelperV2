import type { APIUser } from 'discord.js';

export interface DiscordUserResponse {
  cached: boolean;
  data: APIUser | null;
  maxAge: number;
}
