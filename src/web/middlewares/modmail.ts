import BaseMiddleware from '../private/BaseMiddleware.ts';
import MiddlewareMetadata from '../private/MiddlewareMetadata.ts';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';

const RoleRecheckInterval = 60 * 1000;

class Modmail extends BaseMiddleware {
  override readonly metadata = new MiddlewareMetadata('modmail');

  override register(): void {
    this.web.router.use(['/modmail', '/api/modmail'], async (request, response, next) => {
      if (!this.web.application.modmail.config.enabled) {
        return response.status(404).json({ success: false, data: null, info: 'Not found' });
      }

      const path = request.originalUrl.split('?')[0] ?? '';
      if (/^\/(?:api\/)?modmail\/files\//.test(path)) return next();
      if (!(await this.authorizeStaff(request, response))) return;
      next();
    });
  }

  async authorizeStaff(request: Request, response: Response): Promise<boolean> {
    const discordId = request.session.discordUserId;
    if (!discordId) {
      response.redirect(`/api/discord/login?returnTo=${encodeURIComponent(request.originalUrl)}`);
      return false;
    }

    if ((request.session.modmailRoleCheckedAt ?? 0) + RoleRecheckInterval <= Date.now()) {
      if (!(await this.web.application.modmail.isSupport(discordId))) {
        response.status(401).json({ success: false, data: null, info: 'Unauthorized' });
        return false;
      }
      request.session.modmailRoleCheckedAt = Date.now();
    }

    request.session.modmailCsrf ??= randomBytes(16).toString('hex');
    return true;
  }

  getStaffSession(request: Request): { discordId: string; csrf: string } | undefined {
    const discordId = request.session.discordUserId;
    const csrf = request.session.modmailCsrf;
    return discordId && csrf ? { discordId, csrf } : undefined;
  }
}

export default Modmail;
