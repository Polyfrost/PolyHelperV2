import BaseScript from '../private/BaseScript.ts';
import PolyHelperError from '../../private/error.ts';
import ScriptMetadata from '../private/metadata/ScriptMetadata.ts';

class CloseTicketsWithoutUserScript extends BaseScript {
  override readonly metadata = new ScriptMetadata('closeTicketsWithoutUser');

  override async execute() {
    if (!this.scripts.application.discord.isClientOnline()) {
      throw new PolyHelperError("The discord bot doesn't seam to be online? Please restart the application");
    }
    const tickets = this.scripts.application.database.getTickets({ closed: false, pinned: false, hasAutoClose: false });
    for (const ticket of tickets) {
      const user = await ticket.getOwnerDiscord().catch(() => null);
      if (user) continue;
      await ticket.close({
        reason: 'User Left. Auto-closing...',
        executor: this.scripts.application.discord.client.user
      });
    }
  }
}

export default CloseTicketsWithoutUserScript;
