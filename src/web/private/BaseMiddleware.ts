import type MiddlewareMetadata from './MiddlewareMetadata.ts';
import type WebManager from '../WebManager.ts';

abstract class BaseMiddleware {
  abstract readonly metadata: MiddlewareMetadata;
  constructor(protected readonly web: WebManager) {}
  abstract register(): void;
}

export default BaseMiddleware;
