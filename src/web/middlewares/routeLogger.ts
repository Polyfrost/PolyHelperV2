import BaseMiddleware from '../private/BaseMiddleware.ts';
import MiddlewareMetadata from '../private/MiddlewareMetadata.ts';
import prettyMilliseconds from 'pretty-ms';

class RouteLogger extends BaseMiddleware {
  override readonly metadata = new MiddlewareMetadata('routeLogger');

  override register(): void {
    this.web.router.use('/', (request, response, next) => {
      const startedAt = performance.now();
      response.on('finish', () => {
        const duration = performance.now() - startedAt;
        const message = `[${request.method}] [${response.statusCode}] ${request.path} ${duration.toFixed(2)}ms (${prettyMilliseconds(duration)})`;
        if (response.locals.cached === true) console.web.hit(message);
        else if (response.locals.cached === false) console.web.miss(message);
        else console.web.info(message);
      });
      next();
    });
  }
}

export default RouteLogger;
