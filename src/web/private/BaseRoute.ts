import Application from '../../Application.ts';
import DiscordAuthenticationRequiredError from './DiscordAuthenticationRequiredError.ts';
import { isAxiosError } from 'axios';
import type BaseMetadata from '../../private/BaseMetadata.ts';
import type DiscordAuth from '../middlewares/discordAuth.ts';
import type WebManager from '../WebManager.ts';
import type { APIUser } from 'discord.js';
import type { DiscordUserResponse } from '../../types/web.ts';
import type { Request, Response } from 'express';

abstract class BaseRoute {
  abstract readonly metadata: BaseMetadata;
  constructor(protected readonly web: WebManager) {}
  abstract register(): void;

  protected getDiscordSession(request: Request, response: Response): { userId: string } {
    const auth = this.web.getMiddleware<DiscordAuth>('discordAuth');
    if (!auth) throw new Error('Discord auth middleware is unavailable');
    const user = auth.getSession(request);
    if (!user) {
      response.redirect(`/api/discord/login?returnTo=${encodeURIComponent(request.originalUrl)}`);
      throw new DiscordAuthenticationRequiredError();
    }
    return user;
  }

  protected async getDiscordUser(userId: APIUser['id']): Promise<DiscordUserResponse | null> {
    if (!/^\d{17,20}$/.test(userId)) return null;
    const cache = Application.cache.get<{ value: APIUser | null }>(`discord:user:${userId}`);
    if (cache) {
      if (cache.value === null) return null;
      return { cached: true, data: cache.value, maxAge: Application.cache.remainingTtl(`discord:user:${userId}`) };
    }
    const data = await Application.cachedRequest(`discord:user:${userId}`, async () => {
      try {
        const response = await Application.request<APIUser>(`https://discord.com/api/v10/users/${userId}`, {
          headers: { authorization: `Bot ${this.web.application.config.discord.token}` }
        });
        return response.data;
      } catch (error) {
        if (isAxiosError(error) && error.response?.status === 404) return null;
        throw error;
      }
    });
    if (data === null) return null;
    return { cached: false, data, maxAge: Application.cache.remainingTtl(`discord:user:${userId}`) };
  }
}

export default BaseRoute;
