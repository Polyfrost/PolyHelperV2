import BaseRoute from './BaseRoute.ts';
import { randomBytes } from 'node:crypto';
import type Modmail from '../middlewares/modmail.ts';
import type { ModmailIdentity } from '../../types/modmail.ts';
import type { Request, Response } from 'express';

abstract class BaseModmailRoute extends BaseRoute {
  protected get modmail() {
    return this.web.application.modmail;
  }

  protected get config() {
    return this.web.application.config.web;
  }

  protected getStaffSession(request: Request) {
    const middleware = this.web.getMiddleware<Modmail>('modmail');
    if (!middleware) throw new Error('Modmail middleware is unavailable');
    return middleware.getStaffSession(request);
  }

  protected async readForm(request: Request): Promise<FormData | null> {
    const maxBytes = this.config.maxUploadMB * 1024 * 1024;
    if (Number(request.headers['content-length'] ?? 0) > maxBytes) return null;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > maxBytes) return null;
      chunks.push(buffer);
    }
    return await new Request('http://localhost/', {
      method: 'POST',
      headers: { 'Content-Type': request.headers['content-type'] ?? 'application/x-www-form-urlencoded' },
      body: Buffer.concat(chunks)
    }).formData();
  }

  protected async staffIdentity(discordId: string): Promise<ModmailIdentity> {
    const user = await this.web.application.discord.client?.users.fetch(discordId);
    if (!user) throw new Error('Could not fetch your Discord account');
    return this.modmail.staffIdentityForDiscordUser(user);
  }

  protected getTime(timestamp: number): string {
    return new Date(timestamp).toISOString().replace('T', ' ').slice(0, 16);
  }

  protected page(response: Response, title: string, view: string, locals: Record<string, unknown> = {}): void {
    const nonce = randomBytes(16).toString('base64');
    response
      .status(200)
      .set({
        'Content-Security-Policy': `default-src 'self'; script-src 'self' 'nonce-${nonce}'; img-src 'self' https://cdn.discordapp.com https://media.discordapp.net; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'`,
        'X-Content-Type-Options': 'nosniff'
      })
      .render(view, { title, ...locals, nonce });
  }
}

export default BaseModmailRoute;
