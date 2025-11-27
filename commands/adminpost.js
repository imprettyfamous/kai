// commands/adminpost.js
const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  EmbedBuilder
} = require('discord.js');
const path = require('path');
const config = require('../config.json');
const { getRankedEntries } = require('../helpers/ladder');
const { getRankMessageMeta, saveRankMessageMeta } = require('../helpers/rankMessage');
const { refreshRankLedger } = require('../helpers/rankLedger');


module.exports = {
  data: new SlashCommandBuilder()
    .setName('adminpost')
    .setDescription('Admin tool to post Kai system messages.')
    .addStringOption(opt =>
      opt.setName('type')
        .setDescription('What do you want Kai to post?')
        .setRequired(true)
        .addChoices(
          { name: 'Rogue Registry', value: 'registry' },
          { name: 'Rank Ledger', value: 'ledger' }
        )
    ),

  async execute(interaction, client) {
    // ── Permission check ────────────────────────────────
    const adminRoleId = config.roles?.admin;
    const hasAdminRole =
      adminRoleId && interaction.member.roles.cache.has(adminRoleId);
    const hasManageGuild = interaction.member.permissions.has('ManageGuild');

    if (!hasAdminRole && !hasManageGuild) {
      return interaction.reply({
        content: 'You are not allowed to use this command.',
        ephemeral: true
      });
    }

    const type = interaction.options.getString('type');

    // Defer so Discord doesn’t expire the interaction (3s limit)
    // and so our follow-up is always an editReply.
    await interaction.deferReply({ ephemeral: true });

    // ── ROGUE REGISTRY ─────────────────────────────────
    if (type === 'registry') {
      const embed = new EmbedBuilder()
        .setTitle('<:crow1:1442631293090267318> 夜骸 Rogue Registry')
        .setDescription(
          'Register or update your player information.\n\n' +
          'Once registered, you will be eligible to compete for a top rank in the guild.\n' +
          '*(This does not reset your win/loss record.)*'
        )
        .setColor(0x000000);

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('rogue_register_button')
          .setLabel('Register')
          .setStyle(ButtonStyle.Primary)
      );

      // Prefer the configured registry channel; fallback to current channel
      const targetChannelId = config.channels?.rogueRegistry || interaction.channelId;

      try {
        const channel = await client.channels.fetch(targetChannelId);

        await channel.send({
          embeds: [embed],
          components: [row]
        });

        return interaction.editReply({
          content: `Posted the Rogue Registry in <#${channel.id}>.`
        });
      } catch (err) {
        console.error('Error posting Rogue Registry:', err);
        return interaction.editReply({
          content: 'Kai could not post the Rogue Registry. Check my channel permissions.'
        });
      }
    }

// ── RANK LEDGER ────────────────────────────────────
if (type === 'ledger') {
  try {
    const result = await refreshRankLedger(client);

    if (result === 'missing-channel') {
      return interaction.editReply({
        content: 'No rankLedger channel is configured in config.json.'
      });
    }

    if (result === 'updated') {
      return interaction.editReply({
        content: 'Updated the existing Rank Ledger message.'
      });
    }

    if (result === 'created') {
      return interaction.editReply({
        content: 'Posted a new Rank Ledger message.'
      });
    }

    // fallback
    return interaction.editReply({
      content: 'Refreshed the Rank Ledger.'
    });
  } catch (err) {
    return interaction.editReply({
      content: 'Kai could not refresh the Rank Ledger. Check my permissions & logs.'
    });
  }
}

  }
};
