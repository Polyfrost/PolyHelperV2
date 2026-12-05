import BaseMetadata from '../../../private/BaseMetadata.ts';
import BaseModmailRoute from '../../private/BaseModmailRoute.ts';

class ModmailListRoute extends BaseModmailRoute {
  override readonly metadata = new BaseMetadata('modmailList');

  override register(): void {
    this.web.router.get('/modmail', async (request, response) => {
      const session = this.getStaffSession(request);
      if (!session) return;
      const open = this.modmail.store.getTickets(false, 200);
      const closed = this.modmail.store.getTickets(true, 50);
      const renderTickets = (tickets: typeof open) =>
        tickets.map((ticket) => ({
          id: encodeURIComponent(ticket.id),
          people:
            this.modmail.store
              .getParticipants(ticket.id)
              .map((participant) => participant.name)
              .join(', ') || 'unknown',
          lastMessage: this.time(ticket.lastMessageTimestamp)
        }));
      this.page(response, 'Modmail', 'modmail-list', {
        csrf: session.csrf,
        open: renderTickets(open),
        closed: renderTickets(closed)
      });
    });
  }
}

export default ModmailListRoute;
