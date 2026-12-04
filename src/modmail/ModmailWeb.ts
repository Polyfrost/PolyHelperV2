import PolyHelperError from '../private/error.ts';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import { ModmailNotePrefix } from './ModmailManager.ts';
import { createReadStream } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { toError } from '../utils/miscUtils.ts';
import type Application from '../Application.ts';
import type { Lifecycle } from '../private/Lifecycle.ts';
import type { ModmailIdentity, ModmailTicket } from '../types/modmail.ts';

interface Session {
  discordId: string;
  csrf: string;
  expires: number;
  roleCheckedAt: number;
}

const SessionCookie = 'modmail_session';
const OAuthStateCookie = 'modmail_oauth_state';
const SessionLifetime = 7 * 24 * 60 * 60 * 1000;
const RoleRecheckInterval = 60 * 1000;
const MaxFormBytes = 64 * 1024;
const OpenTicketLimit = 200;
// Served inline; anything else (html, svg, ...) downloads so it can't run script on this origin.
const InlineTypes = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm|quicktime)|text\/plain)/;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

class ModmailWeb implements Lifecycle {
  private readonly sessions = new Map<string, Session>();
  private server?: Server;
  constructor(private readonly application: Application) {}

  private get config() {
    return this.application.config.modmail.web;
  }

  private get modmail() {
    return this.application.modmail;
  }

  async start(): Promise<void> {
    if (!this.application.config.modmail.enabled || !this.config.enabled || this.server) return;
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((error: unknown) => {
        this.application.logError(toError(error), [{ name: 'Source', value: 'Modmail website' }]);
        if (!res.headersSent) this.send(res, 500, 'Something went wrong');
        else res.end();
      });
    });
    const server = this.server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.config.port, () => {
        server.off('error', reject);
        resolve();
      });
    });
    console.other(`Modmail website listening on ${this.config.port} (${this.config.publicUrl})`);
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', this.config.publicUrl);
    const parts = url.pathname.split('/').filter(Boolean);
    if (req.method === 'GET' && parts[0] === 'files' && parts[1]) return await this.serveFile(req, res, parts[1]);
    if (req.method === 'GET' && url.pathname === '/login') return this.login(res);
    if (req.method === 'GET' && url.pathname === '/callback') return await this.callback(req, res, url);

    const session = await this.getSession(req);
    if (!session) return this.redirect(res, '/login');
    if (req.method === 'GET' && url.pathname === '/') return this.ticketList(res);
    if (req.method === 'GET' && parts[0] === 't' && parts[1] && parts.length === 2) {
      return this.ticketPage(res, session, parts[1]);
    }
    if (req.method === 'POST') {
      const form = await this.readForm(req);
      if (!form) return this.send(res, 413, 'Form is too big');
      if (form.get('csrf') !== session.csrf) return this.send(res, 403, 'Bad form token, reload the page');
      if (url.pathname === '/logout') {
        this.sessions.delete(this.getCookie(req, SessionCookie) ?? '');
        return this.redirect(res, '/login');
      }
      if (parts[0] === 't' && parts[1] && parts[2] === 'reply') return await this.reply(res, session, parts[1], form);
      if (parts[0] === 't' && parts[1] && parts[2] === 'close') return await this.close(res, session, parts[1], form);
    }
    this.send(res, 404, 'Not found');
  }

  private login(res: ServerResponse) {
    const state = randomBytes(16).toString('hex');
    res.setHeader('Set-Cookie', `${OAuthStateCookie}=${state}; Path=/callback; Max-Age=600${this.cookieFlags}`);
    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      scope: 'identify',
      redirect_uri: `${this.config.publicUrl}/callback`,
      state
    });
    this.redirect(res, `https://discord.com/oauth2/authorize?${params}`);
  }

  private async callback(req: IncomingMessage, res: ServerResponse, url: URL) {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const expectedState = this.getCookie(req, OAuthStateCookie);
    res.setHeader('Set-Cookie', `${OAuthStateCookie}=; Path=/callback; Max-Age=0${this.cookieFlags}`);
    if (!code || !state || state !== expectedState) return this.send(res, 400, 'Login expired, try again');

    const token = await fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: `${this.config.publicUrl}/callback`,
        client_id: this.clientId,
        client_secret: this.config.clientSecret
      })
    });
    if (!token.ok) return this.send(res, 400, 'Discord login failed');
    const { access_token: accessToken } = (await token.json()) as { access_token: string };
    const me = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!me.ok) return this.send(res, 400, 'Discord login failed');
    const { id } = (await me.json()) as { id: string };

    if (!(await this.modmail.isSupport(id))) return this.send(res, 403, 'Only the support team can use this');

    const sessionId = randomBytes(32).toString('hex');
    this.sessions.set(sessionId, {
      discordId: id,
      csrf: randomBytes(16).toString('hex'),
      expires: Date.now() + SessionLifetime,
      roleCheckedAt: Date.now()
    });
    res.appendHeader(
      'Set-Cookie',
      `${SessionCookie}=${sessionId}; Path=/; Max-Age=${SessionLifetime / 1000}${this.cookieFlags}`
    );
    this.redirect(res, '/');
  }

  private ticketList(res: ServerResponse) {
    const row = (ticket: ModmailTicket) => {
      const people = this.modmail.store
        .getParticipants(ticket.id)
        .map((participant) => escapeHtml(participant.name))
        .join(', ');
      return `<li><a href="/t/${ticket.id}">${people || 'unknown'}</a> <small>${this.time(ticket.lastMessageTimestamp)}</small></li>`;
    };
    const open = this.modmail.store.getTickets(false, OpenTicketLimit);
    const closed = this.modmail.store.getTickets(true, 50);
    const openHeading =
      open.length < OpenTicketLimit
        ? `Open (${open.length})`
        : `Open (${OpenTicketLimit} most recently active, older ones are linked from their Discord thread)`;
    this.page(
      res,
      'Modmail',
      `<h1>${openHeading}</h1><ul>${open.map(row).join('')}</ul><h2>Recently closed</h2><ul>${closed.map(row).join('')}</ul>`
    );
  }

  private ticketPage(res: ServerResponse, session: Session, ticketId: string) {
    const ticket = this.modmail.store.getTicket(ticketId);
    if (!ticket) return this.send(res, 404, 'Ticket not found');
    const attachments = this.modmail.store.getAttachmentsForTicket(ticket.id);
    const people = this.modmail.store
      .getParticipants(ticket.id)
      .map((participant) => {
        const accounts = this.modmail.store
          .getAccounts(participant.id)
          .map((account) => `${account.platform}: ${escapeHtml(account.name)} (${escapeHtml(account.externalId)})`)
          .join(', ');
        return `<li>${escapeHtml(participant.name)}${participant.staff ? ' (staff)' : ''}, gets messages on ${participant.platform}. ${accounts}</li>`;
      })
      .join('');
    const messages = this.modmail.store
      .getMessages(ticket.id)
      .map((message) => {
        const files = attachments
          .filter((attachment) => attachment.messageId === message.id)
          .map((attachment) => {
            const href = escapeHtml(
              attachment.remoteUrl ?? `/files/${attachment.id}/${encodeURIComponent(attachment.name)}`
            );
            return attachment.contentType?.startsWith('image/')
              ? `<a href="${href}"><img src="${href}" alt="${escapeHtml(attachment.name)}"></a>`
              : `<a href="${href}">${escapeHtml(attachment.name)}</a>`;
          })
          .join(' ');
        const classes = [message.staff ? 'staff' : 'user', message.internal ? 'note' : ''].join(' ');
        return `<div class="msg ${classes}"><b>${escapeHtml(message.authorName)}</b> <small>${message.platform} · ${this.time(message.timestamp)}${message.internal ? ' · internal note' : ''}</small><p>${escapeHtml(message.content)}</p>${files}</div>`;
      })
      .join('');
    const csrf = escapeHtml(session.csrf);
    const forms = ticket.closed
      ? `<p>Closed: ${escapeHtml(ticket.closedReason ?? '')}</p>`
      : `<form method="post" action="/t/${ticket.id}/reply"><input type="hidden" name="csrf" value="${csrf}"><textarea name="content" rows="4" placeholder="Reply (start with // for an internal note)"></textarea><button>Send</button></form>
<form method="post" action="/t/${ticket.id}/close"><input type="hidden" name="csrf" value="${csrf}"><input name="reason" placeholder="Close reason"><button>Close ticket</button></form>`;
    this.page(res, 'Ticket', `<p><a href="/">All tickets</a></p><h1>Ticket</h1><ul>${people}</ul>${messages}${forms}`);
  }

  private async reply(res: ServerResponse, session: Session, ticketId: string, form: FormData) {
    const ticket = this.modmail.store.getTicket(ticketId);
    const content = String(form.get('content') ?? '').trim();
    if (!ticket || !content) return this.redirect(res, `/t/${ticketId}`);
    const staff = await this.staffIdentity(session);
    const delivered = await this.modmail.onTicket(ticket.id, async (current) => {
      if (current.closed) return 'closed';
      if (!content.startsWith(ModmailNotePrefix)) {
        return await this.modmail.relayFromStaff(current, staff, 'web', content, []);
      }
      await this.modmail.postToThread(current, `**${staff.name}** (web, internal note)`, content, []);
      this.modmail.store.insertMessage(
        { ticketId: ticket.id, identityId: staff.id, platform: 'web', content, internal: 1 },
        []
      );
      return true;
    });
    if (delivered === 'closed') {
      return this.page(
        res,
        'Ticket closed',
        `<p>This ticket was closed before your reply was sent. Nothing was sent.</p><p><a href="/t/${ticket.id}">Back to ticket</a></p>`
      );
    }
    if (!delivered) {
      return this.page(
        res,
        'Not delivered',
        `<p>Your reply was saved but nobody received it.</p><p><a href="/t/${ticket.id}">Back to ticket</a></p>`
      );
    }
    this.redirect(res, `/t/${ticketId}`);
  }

  private async close(res: ServerResponse, session: Session, ticketId: string, form: FormData) {
    const ticket = this.modmail.store.getTicket(ticketId);
    if (ticket && !ticket.closed) {
      await this.modmail.close(
        ticket.id,
        await this.staffIdentity(session),
        String(form.get('reason') ?? '').trim() || 'No reason provided'
      );
    }
    this.redirect(res, `/t/${ticketId}`);
  }

  /** Links are public by unguessable id, since they're sent to users. Internal-note files need a staff session. */
  private async serveFile(req: IncomingMessage, res: ServerResponse, id: string) {
    const attachment = this.modmail.store.getAttachment(id);
    if (!attachment) return this.send(res, 404, 'Not found');
    if (attachment.internal && !(await this.getSession(req))) return this.redirect(res, '/login');
    if (attachment.remoteUrl) return this.redirect(res, attachment.remoteUrl);
    const path = this.modmail.filePath(attachment.id);
    const info = await stat(path).catch(() => null);
    if (!info) return this.send(res, 404, 'Not found');
    const inline = attachment.contentType !== null && InlineTypes.test(attachment.contentType);
    res.writeHead(200, {
      'Content-Type': inline ? (attachment.contentType ?? 'application/octet-stream') : 'application/octet-stream',
      'Content-Length': info.size,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox"
    });
    createReadStream(path).pipe(res);
  }

  private async staffIdentity(session: Session): Promise<ModmailIdentity> {
    const user = await this.application.discord.client?.users.fetch(session.discordId);
    if (!user) throw new PolyHelperError('Could not fetch your Discord account');
    return this.modmail.staffIdentityForDiscordUser(user);
  }

  private get clientId(): string {
    const id = this.application.discord.client?.user?.id;
    if (!id) throw new PolyHelperError("The discord bot isn't online");
    return id;
  }

  private get cookieFlags(): string {
    return `; HttpOnly; SameSite=Lax${this.config.publicUrl.startsWith('https://') ? '; Secure' : ''}`;
  }

  private getCookie(req: IncomingMessage, name: string): string | undefined {
    return req.headers.cookie
      ?.split(';')
      .map((part) => part.trim().split('='))
      .find(([key]) => key === name)?.[1];
  }

  private async getSession(req: IncomingMessage): Promise<Session | undefined> {
    const id = this.getCookie(req, SessionCookie);
    if (!id) return undefined;
    const session = this.sessions.get(id);
    if (!session || session.expires < Date.now() || !(await this.isStaff(session))) {
      this.sessions.delete(id);
      return undefined;
    }
    return session;
  }

  /** Rechecks the support role at most once per `RoleRecheckInterval`, so removed staff lose access quickly. */
  private async isStaff(session: Session): Promise<boolean> {
    if (session.roleCheckedAt + RoleRecheckInterval > Date.now()) return true;
    if (!(await this.modmail.isSupport(session.discordId))) return false;
    session.roleCheckedAt = Date.now();
    return true;
  }

  private async readForm(req: IncomingMessage): Promise<FormData | null> {
    if (Number(req.headers['content-length'] ?? 0) > MaxFormBytes) return null;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MaxFormBytes) return null;
      chunks.push(chunk as Buffer);
    }
    return await new Request('http://localhost/', {
      method: 'POST',
      headers: { 'Content-Type': req.headers['content-type'] ?? 'application/x-www-form-urlencoded' },
      body: Buffer.concat(chunks)
    }).formData();
  }

  private time(timestamp: number): string {
    return new Date(timestamp).toISOString().replace('T', ' ').slice(0, 16);
  }

  private page(res: ServerResponse, title: string, body: string) {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font:15px system-ui;max-width:900px;margin:0 auto;padding:16px;background:#111;color:#ddd}a{color:#7ab}
.msg{border-left:3px solid #555;padding:4px 10px;margin:10px 0}.msg.staff{border-color:#266fdd}.msg.note{opacity:.7;border-style:dashed}
.msg p{white-space:pre-wrap;margin:4px 0}img{max-width:320px;max-height:240px}textarea,input{width:100%;box-sizing:border-box;margin:6px 0;background:#222;color:#ddd;border:1px solid #444;padding:6px}</style></head><body>${body}</body></html>`);
  }

  private redirect(res: ServerResponse, location: string) {
    res.writeHead(302, { Location: location });
    res.end();
  }

  private send(res: ServerResponse, status: number, text: string) {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(text);
  }
}

export default ModmailWeb;
