import BaseMetadata from '../../../../private/BaseMetadata.ts';
import BaseModmailRoute from '../../../private/BaseModmailRoute.ts';
import type DiscordAuth from '../../../middlewares/discordAuth.ts';
import type Modmail from '../../../middlewares/modmail.ts';

class DiscordLogoutRoute extends BaseModmailRoute {
  override readonly metadata = new BaseMetadata('discordLogout');

  override register(): void {
    const auth = this.web.getMiddleware<DiscordAuth>('discordAuth');
    if (!auth) throw new Error('Discord auth middleware is unavailable');
    const modmail = this.web.getMiddleware<Modmail>('modmail');
    if (!modmail) throw new Error('Modmail middleware is unavailable');

    this.web.router.get('/api/discord/logout', async (request, response) => {
      await auth.clearSession(request, response);
      response.redirect('/api/discord/login');
    });

    this.web.router.post('/api/discord/logout', async (request, response) => {
      if (!(await modmail.authorizeStaff(request, response))) return;
      const session = this.getStaffSession(request);
      if (!session) return;
      const form = await this.readForm(request);
      if (!form) {
        return response
          .status(413)
          .json({ success: false, data: null, info: `Upload is over ${this.config.maxUploadMB} MB` });
      }
      if (form.get('csrf') !== session.csrf) {
        return response.status(403).json({ success: false, data: null, info: 'Bad form token, reload the page' });
      }
      const auth = this.web.getMiddleware<DiscordAuth>('discordAuth');
      if (!auth) throw new Error('Discord auth middleware is unavailable');
      await auth.clearSession(request, response);
      response.status(200).json({ success: true, data: null, info: 'Signed out' });
    });
  }
}

export default DiscordLogoutRoute;
