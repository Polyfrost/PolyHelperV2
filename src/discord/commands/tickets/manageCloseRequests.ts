import DiscordCommand from '../../private/interactions/commands/DiscordCommand.ts';
import DiscordCommandMetadata from '../../private/interactions/commands/DiscordCommandMetadata.ts';
import PolyHelperError from '../../../private/error.ts';
import { type ChatInputCommandInteraction, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { InteractionResponse, type InteractionWithGuild } from '../../../types/discord.ts';

class ManageCloseRequestsCommand extends DiscordCommand {
  override readonly metadata = new DiscordCommandMetadata()
    .setName('manage-close-requests')
    .addSubcommand((option) =>
      option
        .setName('view')
        .setDescription('view a close request')
        .addStringOption((option) =>
          option
            .setName('close-request-id')
            .setDescription('the close request id')
            .setRequired(true)
            .setAutocomplete(true)
        )
    )
    .addSubcommand((option) =>
      option
        .setName('remove')
        .setDescription('remove a close request')
        .addStringOption((option) =>
          option
            .setName('close-request-id')
            .setDescription('the close request id')
            .setRequired(true)
            .setAutocomplete(true)
        )
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setResponse(InteractionResponse.None)
    .setFetchGuildMember(false);

  async executeView(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const id = interaction.options.getString('close-request-id', true);
    const closeRequest = this.discord.application.database.getCloseRequest(id);
    if (!closeRequest) throw new PolyHelperError('Could not find this close request?');
    await interaction.followUp(closeRequest.toMessageData());
  }

  async executeRemove(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const id = interaction.options.getString('close-request-id', true);
    const closeRequest = this.discord.application.database.getCloseRequest(id);
    if (!closeRequest) throw new PolyHelperError('Could not find this close request?');
    this.discord.application.database.deleteCloseRequest(id);
    await interaction.followUp({ content: `Close Request "${closeRequest.id}" deleted.` });
  }

  override execute(interaction: ChatInputCommandInteraction): Promise<any> {
    throw new PolyHelperError('Invalid subcommand found');
  }
}

export default ManageCloseRequestsCommand;
