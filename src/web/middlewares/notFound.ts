import BaseMiddleware from '../private/BaseMiddleware.ts';
import MiddlewareMetadata from '../private/MiddlewareMetadata.ts';

class NotFound extends BaseMiddleware {
  override readonly metadata = new MiddlewareMetadata('notFound');

  override register(): void {
    this.web.express.use('/', (_request, response) => {
      response.status(404).json({ success: false, data: null, info: 'Invalid route' });
    });
  }
}

export default NotFound;
