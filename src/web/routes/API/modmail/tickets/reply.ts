import BaseMetadata from '../../../../../private/BaseMetadata.ts';
import BaseModmailRoute from '../../../../private/BaseModmailRoute.ts';
import { ModmailNotePrefix } from '../../../../../modmail/ModmailManager.ts';

class ModmailReplyRoute extends BaseModmailRoute {
  override readonly metadata = new BaseMetadata('modmailReply');

  override register(): void {
    this.web.router.post('/api/modmail/tickets/:ticketId/reply', async (request, response) => {
      const session = this.getStaffSession(request);
      if (!session) return;
      const form = await this.readForm(request);
      if (!form) {
        return response
          .status(413)
          .json({ success: false, data: null, info: `Upload is over ${this.config.maxUploadMB} MB` });
      }
      if (form.get('csrf') !== session.csrf) {
        return response.status(403).json({ success: false, data: null, info: 'Bad form token, reload the page' });
      }
      const ticketId = request.params.ticketId;
      const ticket = this.modmail.store.getTicket(ticketId);
      const content = String(form.get('content') ?? '').trim();
      const files = form.getAll('files').filter((file): file is File => file instanceof File && file.size > 0);
      if (!ticket) {
        return response.status(404).json({ success: false, data: null, info: 'Ticket not found' });
      }
      if (ticket.closed || (!content && files.length === 0)) {
        return response.status(400).json({ success: false, data: null, info: 'Cannot reply to this ticket' });
      }
      const staff = await this.staffIdentity(session.discordId);
      const attachments = await this.modmail.saveUploads(files);
      const result = await this.modmail.onTicket(ticket.id, async (current) => {
        if (current.closed) return 'closed';
        if (!content.startsWith(ModmailNotePrefix)) {
          return (await this.modmail.relayFromStaff(current, staff, 'web', content, attachments))
            ? 'sent'
            : 'undelivered';
        }
        this.modmail.store.insertMessage(
          { ticketId: current.id, identityId: staff.id, platform: 'web', content, internal: 1 },
          attachments
        );
        await this.modmail.postToThread(current, `**${staff.name}** (web, internal note)`, content, attachments);
        return 'sent';
      });
      if (result === 'closed') {
        this.modmail.discardAttachments(attachments);
        return response.status(400).json({ success: false, data: null, info: 'Cannot reply to this ticket' });
      }
      if (result === 'undelivered') {
        return response
          .status(502)
          .json({ success: false, data: { ticketId: ticket.id }, info: 'Reply was saved but nobody received it' });
      }
      response.status(200).json({ success: true, data: { ticketId: ticket.id }, info: 'Reply sent' });
    });
  }
}

export default ModmailReplyRoute;
