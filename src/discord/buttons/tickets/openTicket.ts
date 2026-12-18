import BasicInteractionMetadata from '../../private/interactions/basic/BasicInteractionMetadata.ts';
import DiscordButton from '../../private/interactions/DiscordButton.ts';
import EmbedHelper from '../../private/EmbedHelper.ts';
import PolyHelperError from '../../../private/error.ts';
import Ticket from '../../../database/private/Ticket.ts';
import { type ButtonInteraction, ChannelType, type Message, MessageFlags, ThreadAutoArchiveDuration } from 'discord.js';
import { InteractionResponse, type InteractionWithGuild } from '../../../types/discord.ts';
import { getUserDisplayName, hasRole } from '../../../utils/discordUtils.ts';

class OpenTicketButton extends DiscordButton {
  override readonly metadata = new BasicInteractionMetadata('openTicket')
    .setResponse(InteractionResponse.Ephemeral)
    .setFetchGuildMember(false);

  override async execute(interaction: InteractionWithGuild<ButtonInteraction>) {
    const [panelId] = this.getArgs(interaction);
    if (panelId === undefined) throw new PolyHelperError('Could not find this panel?');
    const panel = this.discord.application.database.getPanel(panelId);
    if (!panel) throw new PolyHelperError('Could not find this panel?');
    if (!panel.enabled) throw new PolyHelperError('This ticket panel is currently disabled.');

    const tickets = this.discord.application.database.getTickets({
      panelId: panel.id,
      owner: interaction.user.id,
      closed: false
    });
    if (tickets.length >= panel.maxOpenTickets) {
      for (const ticket of tickets) {
        const thread = await ticket.getThread();
        thread.members.add(interaction.user.id);
        await ticket.mentionOwnerInThread('Hey! This is your open ticket');
      }

      return await interaction.followUp({
        embeds: [
          new EmbedHelper()
            .setColor('Red')
            .setTitle('Maximum Tickets Reached')
            .setDescription(
              `You already have the maximum tickets allowed to be opened. I have helpfully pinged you in them\n${tickets
                .map((ticket) => `- <#${ticket.threadId}>`)
                .join('\n')}`
            )
        ]
      });
    }

    const blacklist = this.discord.application.database.getTicketBlacklistUserByUser(interaction.user.id);
    if (blacklist?.active) return await interaction.followUp({ embeds: [blacklist.toUserEmbed()] });

    const requiredRole = await panel.getRequiredOpeningRole();
    if (requiredRole) {
      const has = await hasRole(interaction.member, requiredRole.id);
      if (!has) {
        return await interaction.followUp({
          embeds: [
            new EmbedHelper()
              .setColor('Red')
              .setTitle('Missing Required Role')
              .setDescription(`You must have the <@&${requiredRole.id}> role to open a ticket of this type.`)
          ]
        });
      }
    }

    const id = crypto.randomUUID();
    const channel = await panel.group.getChannel();
    const auditLogReason = `Ticket opened by ${getUserDisplayName(interaction.user)}`;
    const thread = await channel.threads.create({
      name: panel.parseTicketName({ user: interaction.user, shouldReplaceVariables: true }),
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
      type: ChannelType.PrivateThread,
      invitable: false,
      reason: auditLogReason
    });
    await thread.members.add(interaction.user);
    const startingMessage = await thread.send(panel.getStartingMessageData(interaction.user));
    await startingMessage.pin(auditLogReason);

    if (panel.supportTeam) {
      const message = await thread.send({
        content: 'This message is used to add people to the thread without mentioning them. Please ignore it',
        flags: MessageFlags.SuppressNotifications
      });
      await message.edit({
        content: [
          message.content,
          `<@&${panel.supportTeam.supportRole}>`,
          `<@&${panel.supportTeam.newTicketPingRole}>`,
          `<@&${panel.supportTeam.inactivityTicketPingRole}>`
        ].join('\n')
      });
      await message.delete();
      if (panel.supportTeam.additionalRoles.length > 0) {
        const additionalRolesMessage = await thread.send({
          content: 'This message is used to add people to the thread without mentioning them. Please ignore it',
          flags: MessageFlags.SuppressNotifications
        });
        await additionalRolesMessage.edit({
          content: [
            additionalRolesMessage.content,
            ...panel.supportTeam.additionalRoles.map((roleId) => `<@&${roleId}>`)
          ].join('\n')
        });
        await additionalRolesMessage.delete();
      }

      if (panel.pingSupportTeamOnOpen) {
        await thread
          .send({ content: `<@&${panel.supportTeam.newTicketPingRole}>` })
          .then((message) => message.delete());
      }
    }

    let logMessage: Message | undefined;
    if (panel.shouldLogTicketOpening) {
      const ticketLogs = await this.discord.getChannel('ticketLogs');
      logMessage = await ticketLogs.send({
        ...Ticket.getTicketLogMessageData({ user: interaction.user, thread, id, closed: false }),
        allowedMentions: { parse: [] }
      });
    }

    const ticket = this.discord.application.database.insertTicket({
      id,
      panelId: panel.id,
      threadId: thread.id,
      owner: interaction.user.id,
      startingMessageId: startingMessage.id,
      name: thread.name,
      ticketLogsMesageId: logMessage?.id ?? null
    });
    await ticket.rename({ executor: interaction.user, silent: true });
    await interaction.followUp({
      embeds: [new EmbedHelper().setTitle('Ticket').setDescription(`Opened a ticket: <#${thread.id}>`)]
    });
  }
}

export default OpenTicketButton;
