import DiscordCommand from '../../private/interactions/commands/DiscordCommand.ts';
import DiscordCommandMetadata from '../../private/interactions/commands/DiscordCommandMetadata.ts';
import { type ChatInputCommandInteraction, PermissionFlagsBits } from 'discord.js';
import { InteractionPermission, InteractionResponse, type InteractionWithGuild } from '../../../types/discord.ts';

class ExecuteSQLCommand extends DiscordCommand {
  override readonly metadata = new DiscordCommandMetadata()
    .setName('execute-sql')
    .setDescription('Execute SQL as the bot')
    .addStringOption((option) => option.setName('sql').setDescription('SQL to execute').setRequired(true))
    .setPermission(InteractionPermission.Owner)
    .setResponse(InteractionResponse.Ephemeral)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

  override async execute(interaction: InteractionWithGuild<ChatInputCommandInteraction>) {
    const sql = interaction.options.getString('sql', true);
    const database = this.discord.application.database.connection;

    let output: string;
    try {
      const statement = database.prepare(sql);
      if (statement.reader) {
        const rows = statement.all();
        output = rows.length === 0 ? 'No rows returned.' : this.serialize(rows);
      } else {
        const result = statement.run();
        output = `Executed successfully. ${result.changes} row(s) changed.`;
      }
    } catch (error) {
      if (error instanceof Error && /more than one statement|one statement at a time/i.test(error.message)) {
        database.exec(sql);
        output = 'Executed successfully.';
      } else {
        throw error;
      }
    }

    await interaction.followUp({ content: this.truncate(output) });
  }

  private serialize(value: unknown): string {
    const serialized = JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? item.toString() : item), 2);
    return serialized ? `\`\`\`json\n${serialized}\n\`\`\`` : 'No rows returned.';
  }

  private truncate(value: string): string {
    const limit = 2000;
    return value.length <= limit ? value : `${value.slice(0, limit - 16)}\n... truncated`;
  }
}

export default ExecuteSQLCommand;
