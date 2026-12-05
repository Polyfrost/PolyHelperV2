import BaseMetadata from '../../private/BaseMetadata.ts';
import BaseRoute from '../private/BaseRoute.ts';

class HomeRoute extends BaseRoute {
  override readonly metadata = new BaseMetadata('home');

  override register(): void {
    this.web.router.get('/', (request, response) => {
      const user = this.getDiscordSession(request, response);
      response.render('index', user);
    });
  }
}

export default HomeRoute;
