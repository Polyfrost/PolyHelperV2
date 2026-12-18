import BaseMetadata from '../../../../../private/BaseMetadata.ts';
import BaseModmailRoute from '../../../../private/BaseModmailRoute.ts';

class ModmailCloseRoute extends BaseModmailRoute {
  override readonly metadata = new BaseMetadata('modmailClose');

  override register(): void {
    this.web.router.post('/api/modmail/tickets/:ticketId/close', async (request, response) => {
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
      if (!ticket) {
        return response.status(404).json({ success: false, data: null, info: 'Ticket not found' });
      }
      if (!ticket.closed) {
        await this.modmail.close(
          ticket.id,
          await this.staffIdentity(session.discordId),
          String(form.get('reason') ?? '').trim() || 'No reason provided'
        );
      }
      response.status(200).json({ success: true, data: { ticketId: ticket.id }, info: 'Ticket closed' });
    });
  }
}

export default ModmailCloseRoute;
