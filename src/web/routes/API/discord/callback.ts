import Application from '../../../../Application.ts';
import BaseMetadata from '../../../../private/BaseMetadata.ts';
import BaseRoute from '../../../private/BaseRoute.ts';
import type DiscordAuth from '../../../middlewares/discordAuth.ts';
import type { APIUser } from 'discord.js';

class DiscordCallbackRoute extends BaseRoute {
  override readonly metadata = new BaseMetadata('discordCallback');

  override register(): void {
    const auth = this.web.getMiddleware<DiscordAuth>('discordAuth');
    if (!auth) throw new Error('Discord auth middleware is unavailable');

    this.web.router.get('/api/discord/callback', async (request, response) => {
      const code = request.query.code;
      const state = request.query.state;
      const returnTo = typeof state === 'string' ? auth.consumeOAuthState(request, state) : undefined;
      if (typeof code !== 'string' || !returnTo) {
        return response.status(400).send('Invalid Discord OAuth callback');
      }

      const clientId = Buffer.from(this.web.application.config.discord.token.split('.')[0] ?? '', 'base64').toString(
        'ascii'
      );
      const redirectUri = `${this.web.application.config.web.publicUrl}/api/discord/callback`;
      const tokenResponse = await Application.request<{ access_token: string }>(
        'https://discord.com/api/oauth2/token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          data: new URLSearchParams([
            ['client_id', clientId],
            ['client_secret', this.web.application.config.web.clientSecret],
            ['grant_type', 'authorization_code'],
            ['code', code],
            ['redirect_uri', redirectUri]
          ]).toString()
        }
      );
      const userResponse = await Application.request<Pick<APIUser, 'id'>>('https://discord.com/api/v10/users/@me', {
        headers: { Authorization: `Bearer ${tokenResponse.data.access_token}` }
      });
      await auth.createSession(request, userResponse.data.id);
      return response.redirect(returnTo);
    });
  }
}

export default DiscordCallbackRoute;
