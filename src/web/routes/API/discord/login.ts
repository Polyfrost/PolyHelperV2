import BaseMetadata from '../../../../private/BaseMetadata.ts';
import BaseRoute from '../../../private/BaseRoute.ts';
import type DiscordAuth from '../../../middlewares/discordAuth.ts';

class DiscordLoginRoute extends BaseRoute {
  override readonly metadata = new BaseMetadata('discordLogin');

  override register(): void {
    const auth = this.web.getMiddleware<DiscordAuth>('discordAuth');
    if (!auth) throw new Error('Discord auth middleware is unavailable');

    this.web.router.get('/api/discord/login', (request, response) => {
      const returnTo = auth.sanitizeReturnTo(typeof request.query.returnTo === 'string' ? request.query.returnTo : '/');
      if (auth.getSession(request)) return response.redirect(returnTo);

      const clientId = Buffer.from(this.web.application.config.discord.token.split('.')[0] ?? '', 'base64').toString(
        'ascii'
      );
      if (!/^\d+$/.test(clientId)) throw new Error('Could not determine the Discord application ID from the bot token');
      const redirectUri = `${this.web.application.config.web.publicUrl}/api/discord/callback`;
      const authorizeUrl = new URL('https://discord.com/oauth2/authorize');
      authorizeUrl.search = new URLSearchParams([
        ['client_id', clientId],
        ['redirect_uri', redirectUri],
        ['response_type', 'code'],
        ['scope', 'identify'],
        ['state', auth.createOAuthState(request, returnTo)]
      ]).toString();
      response.redirect(authorizeUrl.toString());
    });
  }
}

export default DiscordLoginRoute;
