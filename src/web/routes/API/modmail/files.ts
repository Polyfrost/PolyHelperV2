import BaseMetadata from '../../../../private/BaseMetadata.ts';
import BaseModmailRoute from '../../../private/BaseModmailRoute.ts';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type Modmail from '../../../middlewares/modmail.ts';

const InlineTypes = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm|quicktime)|text\/plain)/;

class ModmailFilesRoute extends BaseModmailRoute {
  override readonly metadata = new BaseMetadata('modmailFiles');

  override register(): void {
    const middleware = this.web.getMiddleware<Modmail>('modmail');
    if (!middleware) throw new Error('Modmail middleware is unavailable');

    this.web.router.get('/api/modmail/files/:id', async (request, response) => {
      const attachment = this.modmail.store.getAttachment(request.params.id);
      if (!attachment) {
        return response.status(404).json({ success: false, data: null, info: 'Attachment not found' });
      }
      if (attachment.internal && !(await middleware.authorizeStaff(request, response))) return;
      if (attachment.remoteUrl) {
        return response
          .status(200)
          .json({
            success: true,
            data: { id: attachment.id, name: attachment.name, url: attachment.remoteUrl, remote: true },
            info: 'Attachment found'
          });
      }
      const path = this.modmail.filePath(attachment.id);
      const info = await stat(path).catch(() => null);
      if (!info) {
        return response.status(404).json({ success: false, data: null, info: 'Attachment not found' });
      }
      return response
        .status(200)
        .json({
          success: true,
          data: {
            id: attachment.id,
            name: attachment.name,
            url: `/modmail/files/${encodeURIComponent(attachment.id)}`,
            contentType: attachment.contentType,
            size: info.size,
            remote: false
          },
          info: 'Attachment found'
        });
    });

    this.web.router.get('/modmail/files/:id', async (request, response) => {
      const attachment = this.modmail.store.getAttachment(request.params.id);
      if (!attachment) return response.status(404).send('Not found');
      if (attachment.internal && !(await middleware.authorizeStaff(request, response))) return;
      if (attachment.remoteUrl) return response.redirect(attachment.remoteUrl);
      const path = this.modmail.filePath(attachment.id);
      const info = await stat(path).catch(() => null);
      if (!info) return response.status(404).send('Not found');
      const inline = attachment.contentType !== null && InlineTypes.test(attachment.contentType);
      response.writeHead(200, {
        'Content-Type': inline ? (attachment.contentType ?? 'application/octet-stream') : 'application/octet-stream',
        'Content-Length': info.size,
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox"
      });
      createReadStream(path).pipe(response);
    });
  }
}

export default ModmailFilesRoute;
