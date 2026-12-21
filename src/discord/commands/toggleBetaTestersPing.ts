import DiscordCommand from '../private/interactions/commands/DiscordCommand.ts';
import DiscordCommandMetadata from '../private/interactions/commands/DiscordCommandMetadata.ts';
import PolyHelperError from '../../private/error.ts';
import { ChannelType, type ChatInputCommandInteraction } from 'discord.js';
import { InteractionResponse, type InteractionWithGuild } from '../../types/discord.ts';
import { SuccessEmbed } from '../private/EmbedHelper.ts';
import { hasRole } from '../../utils/discordUtils.ts';

class ToggleBetaTestersPingCommand extends DiscordCommand {
  override readonly metadata = new DiscordCommandMetadata()
    .setName('toggle-beta-testers-ping')
    .setDescription("Toggle the beta tester's ping role")
    .setResponse(InteractionResponse.Ephemeral);

  override async execute(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    if (
      interaction.channel.type !== ChannelType.GuildText ||
      interaction.channel.parentId !== this.discord.application.config.discord.categories.betaTesters
    ) {
      throw new PolyHelperError(
        'Please run this command in the testing-chat channel. If you cannot access that channel, you do not have permission to execute this command.'
      );
    }

    const has = await hasRole(interaction.member, this.discord.application.config.discord.roles.betaTesterPing);
    if (has) await interaction.member.roles.remove(this.discord.application.config.discord.roles.betaTesterPing);
    else await interaction.member.roles.add(this.discord.application.config.discord.roles.betaTesterPing);

    await interaction.followUp({
      embeds: [
        new SuccessEmbed().setDescription(
          has
            ? 'You will **no longer be mentioned** for testing related stuff.'
            : 'You will **now be mentioned** for testing related stuff.'
        )
      ]
    });
  }
}

export default ToggleBetaTestersPingCommand;
