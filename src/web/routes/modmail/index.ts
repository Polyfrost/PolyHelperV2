import BaseMetadata from '../../../private/BaseMetadata.ts';
import BaseModmailRoute from '../../private/BaseModmailRoute.ts';
import type { ModmailTicket } from '../../../types/modmail.ts';

class ModmailListRoute extends BaseModmailRoute {
  override readonly metadata = new BaseMetadata('modmailList');

  override register(): void {
    this.web.router.get('/modmail', async (request, response) => {
      const session = this.getStaffSession(request);
      if (!session) return;
      const open = this.modmail.store.getTickets(false, 200);
      const closed = this.modmail.store.getTickets(true, 50);
      this.page(response, 'Modmail', 'modmail/index', {
        csrf: session.csrf,
        open: this.reformatTickets(open),
        closed: this.reformatTickets(closed)
      });
    });
  }

  private reformatTickets(tickets: ModmailTicket[]) {
    return tickets.map((ticket) => {
      const discordUserId = this.modmail.store
        .getAccounts(ticket.openedBy)
        .find((account) => account.platform === 'discord')?.externalId;

      return {
        id: encodeURIComponent(ticket.id),
        people:
          this.modmail.store
            .getParticipants(ticket.id)
            .map((participant) => participant.name)
            .join(', ') || 'unknown',
        discordUserId: discordUserId ?? null,
        lastMessage: this.getTime(ticket.lastMessageTimestamp)
      };
    });
  }
}

export default ModmailListRoute;
