import BaseMetadata from '../../../../../private/BaseMetadata.ts';
import BaseRoute from '../../../../private/BaseRoute.ts';
import { getAvatarURL } from '../../../../../utils/discordUtils.ts';

class UserAvatarRoute extends BaseRoute {
  override readonly metadata = new BaseMetadata('userAvatar');

  override register(): void {
    this.web.router.get('/api/discord/user/:userId/avatar', async (request, response) => {
      const user = await this.getDiscordUser(request.params.userId);
      if (user === null || !user.data) {
        return response
          .status(404)
          .set('Cache-Control', 'no-store')
          .json({ success: false, data: null, info: 'User not found' });
      }

      response.set('X-Cache', user.cached === true ? 'HIT' : 'MISS');
      response.locals.cached = user.cached === true;
      return response
        .status(200)
        .set('Cache-Control', `private, max-age=${user.maxAge}, must-revalidate`)
        .json({ success: true, data: getAvatarURL('avatars', user.data.id, user.data.avatar), info: 'Found' });
    });
  }
}

export default UserAvatarRoute;
