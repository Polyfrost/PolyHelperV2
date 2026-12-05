import BaseMiddleware from '../private/BaseMiddleware.ts';
import MiddlewareMetadata from '../private/MiddlewareMetadata.ts';

class UserAgentBlocker extends BaseMiddleware {
  override readonly metadata = new MiddlewareMetadata('userAgentBlocker');

  override register(): void {
    this.web.express.use('/', (request, response, next) => {
      if (!request.get('user-agent')) {
        return response.status(403).json({ success: false, data: null, info: 'No Authentication' });
      }
      next();
    });
  }
}

export default UserAgentBlocker;
