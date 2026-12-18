import BaseMiddleware from '../private/BaseMiddleware.ts';
import DiscordAuthenticationRequiredError from '../private/DiscordAuthenticationRequiredError.ts';
import MiddlewareMetadata from '../private/MiddlewareMetadata.ts';
import { toError } from '../../utils/miscUtils.ts';
import type { NextFunction, Request, Response } from 'express';

class ErrorLogger extends BaseMiddleware {
  override readonly metadata = new MiddlewareMetadata('errorLogger').setShouldDeployLate(true);

  override register(): void {
    this.web.router.use((error: unknown, request: Request, response: Response, next: NextFunction) => {
      if (error instanceof DiscordAuthenticationRequiredError && response.headersSent) return;
      void this.web.application
        .logError(toError(error), [
          { name: 'User Agent', value: request.get('user-agent') || 'Unknown', format: 'Block' },
          { name: 'Path', value: request.path, format: 'Block' },
          { name: 'Method', value: request.method, format: 'Block' }
        ])
        .catch((loggingError: unknown) => console.error(toError(loggingError)));
      if (response.headersSent) return next(error);
      return response
        .status(500)
        .set('Cache-Control', 'no-store')
        .json({ success: false, data: null, info: 'Internal server error' });
    });
  }
}

export default ErrorLogger;
