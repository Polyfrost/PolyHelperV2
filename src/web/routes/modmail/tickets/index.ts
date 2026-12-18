import BaseMetadata from '../../../../private/BaseMetadata.ts';
import BaseModmailRoute from '../../../private/BaseModmailRoute.ts';

class ModmailTicketRoute extends BaseModmailRoute {
  override readonly metadata = new BaseMetadata('modmailTicket');

  override register(): void {
    this.web.router.get('/modmail/tickets/:ticketId', async (request, response) => {
      const session = this.getStaffSession(request);
      if (!session) return;
      const ticketId = request.params.ticketId;
      const ticket = this.modmail.store.getTicket(ticketId);
      if (!ticket) return response.status(404).send('Ticket not found');
      const attachments = this.modmail.store.getAttachmentsForTicket(ticket.id);
      const people = this.modmail.store.getParticipants(ticket.id).map((participant) => {
        const accounts = this.modmail.store.getAccounts(participant.id);
        return {
          name: participant.name,
          staff: participant.staff,
          platform: participant.platform,
          discordUserId: accounts.find((account) => account.platform === 'discord')?.externalId ?? null,
          accounts: accounts.map((account) => ({
            platform: account.platform,
            name: account.name,
            externalId: account.externalId
          }))
        };
      });
      const storedMessages = this.modmail.store.getMessages(ticket.id);
      const discordUserIds = new Map(
        [...new Set(storedMessages.map((message) => message.identityId))].map((identityId) => [
          identityId,
          this.modmail.store.getAccounts(identityId).find((account) => account.platform === 'discord')?.externalId ??
            null
        ])
      );
      const messages = storedMessages.map((message) => ({
        authorName: message.authorName,
        discordUserId: discordUserIds.get(message.identityId) ?? null,
        platform: message.platform,
        timestamp: this.getTime(message.timestamp),
        internal: message.internal,
        staff: message.staff,
        content: message.content,
        files: attachments
          .filter((attachment) => attachment.messageId === message.id)
          .map((attachment) => ({
            href: attachment.remoteUrl ?? `/modmail/files/${encodeURIComponent(attachment.id)}`,
            name: attachment.name,
            image: attachment.contentType?.startsWith('image/') ?? false
          }))
      }));
      this.page(response, 'Ticket', 'modmail/ticket', {
        csrf: session.csrf,
        ticketId: encodeURIComponent(ticket.id),
        closed: ticket.closed,
        closedReason: ticket.closedReason,
        people,
        messages
      });
    });
  }
}

export default ModmailTicketRoute;
