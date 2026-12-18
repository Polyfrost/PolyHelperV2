import BaseMiddleware from '../private/BaseMiddleware.ts';
import MiddlewareMetadata from '../private/MiddlewareMetadata.ts';
import session from 'express-session';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';

const SESSION_DURATION = 24 * 60 * 60 * 1000;
const OAUTH_STATE_DURATION = 10 * 60 * 1000;

class DiscordAuth extends BaseMiddleware {
  override readonly metadata = new MiddlewareMetadata('discordAuth');

  override register(): void {
    const secure = new URL(this.web.application.config.web.publicUrl).protocol === 'https:';
    if (secure) this.web.express.set('trust proxy', 1);

    this.web.router.use(
      session({
        name: 'discord-session',
        secret: this.web.application.config.web.clientSecret,
        resave: false,
        saveUninitialized: false,
        cookie: { maxAge: SESSION_DURATION, httpOnly: true, sameSite: 'lax', secure }
      })
    );
    this.web.router.use('/api', (request, response, next) => {
      const path = new URL(request.originalUrl, 'http://localhost').pathname;
      if (path === '/api/discord/login' || path === '/api/discord/callback' || path.startsWith('/api/modmail/')) {
        return next();
      }
      if (!this.getSession(request)) {
        return response.redirect(`/api/discord/login?returnTo=${encodeURIComponent(request.originalUrl)}`);
      }
      next();
    });
  }

  createOAuthState(request: Request, returnTo: string): string {
    const state = randomBytes(32).toString('base64url');
    request.session.discordOAuthState = state;
    request.session.discordOAuthStateExpiresAt = Date.now() + OAUTH_STATE_DURATION;
    request.session.discordOAuthReturnTo = this.sanitizeReturnTo(returnTo);
    return state;
  }

  consumeOAuthState(request: Request, state: string): string | undefined {
    const isValid =
      request.session.discordOAuthState === state && (request.session.discordOAuthStateExpiresAt ?? 0) > Date.now();
    const returnTo = isValid ? (request.session.discordOAuthReturnTo ?? '/') : undefined;
    delete request.session.discordOAuthState;
    delete request.session.discordOAuthStateExpiresAt;
    delete request.session.discordOAuthReturnTo;
    return returnTo;
  }

  sanitizeReturnTo(returnTo: string): string {
    if (!returnTo.startsWith('/') || returnTo.startsWith('//') || returnTo.includes('\\')) return '/';
    try {
      const url = new URL(returnTo, 'https://local.invalid');
      return url.origin === 'https://local.invalid' ? `${url.pathname}${url.search}${url.hash}` : '/';
    } catch {
      return '/';
    }
  }

  createSession(request: Request, userId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      request.session.regenerate((error) => {
        if (error) return reject(error);
        request.session.discordUserId = userId;
        resolve();
      });
    });
  }

  clearSession(request: Request, response: Response): Promise<void> {
    return new Promise((resolve, reject) => {
      request.session.destroy((error) => {
        if (error) return reject(error);
        response.clearCookie('discord-session', {
          path: '/',
          httpOnly: true,
          sameSite: 'lax',
          secure: new URL(this.web.application.config.web.publicUrl).protocol === 'https:'
        });
        resolve();
      });
    });
  }

  getSession(request: Request): { userId: string } | undefined {
    return request.session.discordUserId ? { userId: request.session.discordUserId } : undefined;
  }
}

export default DiscordAuth;
