import BaseMetadata from '../../../../../private/BaseMetadata.ts';
import BaseRoute from '../../../../private/BaseRoute.ts';

class UserRoute extends BaseRoute {
  override readonly metadata = new BaseMetadata('user');

  override register(): void {
    this.web.router.get('/api/discord/user/:userId', async (request, response) => {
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
        .json({ success: true, data: user.data, info: 'Found' });
    });
  }
}

export default UserRoute;
