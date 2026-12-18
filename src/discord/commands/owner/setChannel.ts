import DiscordCommand from '../../private/interactions/commands/DiscordCommand.ts';
import DiscordCommandMetadata from '../../private/interactions/commands/DiscordCommandMetadata.ts';
import { ChannelType, type ChatInputCommandInteraction } from 'discord.js';
import { type Config, ConfigDiscordChannels } from '../../../types/config.ts';
import { InteractionPermission, InteractionResponse, type InteractionWithGuild } from '../../../types/discord.ts';
import { SuccessEmbed } from '../../private/EmbedHelper.ts';

type ChannelKey = keyof Config['discord']['channels'];

class SetChannelCommand extends DiscordCommand {
  override readonly metadata = new DiscordCommandMetadata()
    .setName('set-channel')
    .setDescription('Set which channel the bot uses for something')
    .addStringOption((option) =>
      option
        .setName('type')
        .setDescription('What the channel is used for')
        .setRequired(true)
        .addChoices(
          Object.keys(ConfigDiscordChannels.shape)
            .filter((key) => key !== 'ticketLogs' && key !== 'botLogs')
            .map((key) => ({ name: key, value: key }))
        )
    )
    .addChannelOption((option) =>
      option.setName('channel').setDescription('Channel').setRequired(true).addChannelTypes(ChannelType.GuildText)
    )
    .setPermission(InteractionPermission.Admin)
    .setResponse(InteractionResponse.Ephemeral);

  override async execute(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    const type = interaction.options.getString('type', true) as ChannelKey;
    const channel = interaction.options.getChannel('channel', true, [ChannelType.GuildText]);
    await this.discord.setChannel(type, channel.id);
    await interaction.followUp({
      embeds: [new SuccessEmbed().setDescription(`\`${type}\` channel set to <#${channel.id}>`)]
    });
  }
}

export default SetChannelCommand;
