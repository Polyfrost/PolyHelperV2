import ExtensionRegistry from '../private/extensions/ExtensionRegistry.ts';
import express, { type Express, type Router as ExpressRouter, Router } from 'express';
import { loadExtensionModules } from '../private/extensions/moduleLoader.ts';
import type Application from '../Application.ts';
import type BaseMiddleware from './private/BaseMiddleware.ts';
import type BaseRoute from './private/BaseRoute.ts';
import type { Lifecycle, LifecycleState } from '../private/Lifecycle.ts';
import type { Server } from 'node:http';

const MiddlewareOrder = ['userAgentBlocker', 'routeLogger', 'discordAuth', 'modmail', 'notFound', 'errorLogger'];

function middlewareRank(middleware: BaseMiddleware): number {
  const index = MiddlewareOrder.indexOf(middleware.metadata.id);
  return index === -1 ? MiddlewareOrder.length : index;
}

class WebManager implements Lifecycle {
  private state: LifecycleState = 'idle';
  private server?: Server;
  private startPromise?: Promise<void>;
  private stopPromise?: Promise<void>;
  readonly #middlewares = new ExtensionRegistry<BaseMiddleware>();
  private middlewaresLoaded: boolean = false;
  readonly #routes = new ExtensionRegistry<BaseRoute>();
  private routesLoaded: boolean = false;
  readonly express: Express = express();
  readonly router: ExpressRouter = Router();
  constructor(readonly application: Application) {
    this.express.set('etag', 'weak');
    this.express.set('view engine', 'ejs');
    this.express.set('views', 'src/web/pages');
    this.express.use(express.static('src/web/public'));
    this.express.use(express.json());
    this.express.use(this.router);
  }

  private async loadMiddlewares(shouldDeployLate: boolean): Promise<void> {
    if (!this.middlewaresLoaded) {
      const modules = await loadExtensionModules<BaseMiddleware, WebManager>(
        new URL('./middlewares/', import.meta.url),
        this
      );
      for (const { extension, source } of modules) {
        this.#middlewares.register(extension.metadata.id, extension, [], source);
      }
      this.middlewaresLoaded = true;
    }
    this.middlewares
      .filter((middleware) => middleware.metadata.shouldDeployLate === shouldDeployLate)
      .sort((a, b) => middlewareRank(a) - middlewareRank(b))
      .forEach((middleware) => middleware.register());
    if (shouldDeployLate) console.web.info(`Successfully loaded ${this.#middlewares.size} middleware(s).`);
  }

  private async loadRoutes(): Promise<void> {
    if (!this.routesLoaded) {
      const modules = await loadExtensionModules<BaseRoute, WebManager>(new URL('./routes/', import.meta.url), this);
      for (const { extension, source } of modules) {
        this.#routes.register(extension.metadata.id, extension, [], source);
      }
      this.routesLoaded = true;
    }
    this.routes.forEach((route) => route.register());
    console.web.info(`Successfully loaded ${this.#routes.size} route(s).`);
  }

  start(): Promise<void> {
    if (!this.application.config.web.enabled || this.state === 'running') return Promise.resolve();
    if (this.state === 'starting') return this.startPromise!;
    if (this.state === 'stopping') return Promise.reject(new Error('Web server is still stopping'));
    this.state = 'starting';
    const startPromise = this.startServer();
    this.startPromise = startPromise;
    void startPromise.then(
      () => {
        if (this.startPromise === startPromise) this.startPromise = undefined;
      },
      () => {
        if (this.startPromise === startPromise) this.startPromise = undefined;
      }
    );
    return startPromise;
  }

  private async startServer(): Promise<void> {
    let server: Server | undefined;
    try {
      await this.loadMiddlewares(false);
      await this.loadRoutes();
      await this.loadMiddlewares(true);
      server = this.express.listen(this.application.config.web.port);
      this.server = server;
      const listeningServer = server;
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => reject(error);
        const onListening = () => {
          listeningServer.off('error', onError);
          resolve();
        };
        listeningServer.once('error', onError);
        listeningServer.once('listening', onListening);
      });
      if (this.state === 'starting') this.state = 'running';
      console.web.info(
        `API listening at http://localhost:${this.application.config.web.port} (${this.application.config.web.publicUrl})`
      );
    } catch (error) {
      if (server && !server.listening && this.server === server) this.server = undefined;
      if (this.state !== 'stopping') this.state = 'idle';
      throw error;
    }
  }

  stop(): Promise<void> {
    if (this.state === 'idle') return Promise.resolve();
    if (this.state === 'stopping') return this.stopPromise!;
    this.state = 'stopping';
    const stopPromise = this.stopServer();
    this.stopPromise = stopPromise;
    void stopPromise.then(
      () => {
        if (this.stopPromise === stopPromise) this.stopPromise = undefined;
      },
      () => {
        if (this.stopPromise === stopPromise) this.stopPromise = undefined;
      }
    );
    return stopPromise;
  }

  private async stopServer(): Promise<void> {
    try {
      await this.startPromise;
      const server = this.server;
      if (server) {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
        if (this.server === server) this.server = undefined;
      }
    } finally {
      this.state = 'idle';
    }
  }

  get middlewares(): readonly BaseMiddleware[] {
    return this.#middlewares.values();
  }

  getMiddleware<Middleware = BaseMiddleware>(id: string): Middleware | undefined {
    return this.#middlewares.get(id) as Middleware | undefined;
  }

  get routes(): readonly BaseRoute[] {
    return this.#routes.values();
  }

  getRoute<Route = BaseRoute>(id: string): Route | undefined {
    return this.#routes.get(id) as Route | undefined;
  }
}

export default WebManager;
