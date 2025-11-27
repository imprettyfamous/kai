// commands/announce.js
const {
  SlashCommandBuilder,
  EmbedBuilder,
  AttachmentBuilder
} = require('discord.js');
const path = require('path');
const config = require('../config.json');

// Simple parser for local times
function parseLocalTime(input) {
  if (!input) return null;
  const s = input.trim();

  // 1) YYYY-MM-DD HH:MM  (e.g. 2025-11-30 14:00)
  let m = s.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/ // 24h
  );
  if (m) {
    const [, year, month, day, hour, minute] = m.map(Number);
    return new Date(year, month - 1, day, hour, minute);
  }

  // 2) MM/DD HH:MM  (uses current year)  e.g. 11/30 14:00
  m = s.match(/^(\d{1,2})\/(\d{1,2})[ T](\d{1,2}):(\d{2})$/);
  if (m) {
    const now = new Date();
    const [, month, day, hour, minute] = m.map(Number);
    return new Date(now.getFullYear(), month - 1, day, hour, minute);
  }

  // 3) HH:MM  (today, 24h) e.g. 14:00
  m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const now = new Date();
    const [, hour, minute] = m.map(Number);
    return new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      hour,
      minute
    );
  }

  // If you want to get fancier later (like "7pm"), we can expand this.
  return null;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('announce')
    .setDescription('Post a Yogai event announcement via Kai.')
    .addStringOption(opt =>
      opt
        .setName('title')
        .setDescription('Title of the event.')
        .setRequired(true)
    )
    .addStringOption(opt =>
      opt
        .setName('description')
        .setDescription('Describe the event.')
        .setRequired(true)
    )
    .addStringOption(opt =>
      opt
        .setName('location')
        .setDescription('In-game location (optional).')
        .setRequired(false)
    )
    .addStringOption(opt =>
      opt
        .setName('time')
        .setDescription(
          'Time (e.g. "11/30 14:00", or "14:00" in your local time).'
        )
        .setRequired(false)
    ),

  async execute(interaction, client) {
    // ── Permission check ────────────────────────────────
    const adminRoleId = config.roles?.admin;
    const rankedRoleId = config.roles?.ranked;

    const member = interaction.member;
    const hasAdminRole =
      adminRoleId && member.roles.cache.has(adminRoleId);
    const hasRankedRole =
      rankedRoleId && member.roles.cache.has(rankedRoleId);
    const hasManageGuild = member.permissions.has('ManageGuild');

    if (!hasAdminRole && !hasRankedRole && !hasManageGuild) {
      return interaction.reply({
        content: 'BAKA. Only ranked Yogai or higher can make announcements.',
        ephemeral: true
      });
    }

    const title = interaction.options.getString('title', true);
    const description = interaction.options.getString('description', true);
    const location = interaction.options.getString('location') || '';
    const timeInput = interaction.options.getString('time') || '';

    // Build description body
    let desc = description.trim();

    if (location) {
      desc += `\n\n**Location:** ${location}`;
    }

    if (timeInput) {
      const parsed = parseLocalTime(timeInput);
      if (parsed) {
        const unix = Math.floor(parsed.getTime() / 1000);
        // Discord-localized timestamp + relative
        desc += `\n**Time:** <t:${unix}:f> (<t:${unix}:R>)`;
      } else {
        // Fallback to raw text if we can't parse it
        desc += `\n**Time:** ${timeInput}`;
      }
    }

    // Prepare attachment
    const file = new AttachmentBuilder(
      path.join(__dirname, '..', 'assets', 'yogai_event.gif')
    ).setName('yogai_event.gif');

    const embed = new EmbedBuilder()
      .setTitle(`<:crow1:1442631293090267318> ${title}`)
      .setDescription(desc)
      .setColor(0x000000)
      .setImage('attachment://yogai_event.gif')
      .setFooter({
        text: 'Yogai event bulletin 〜 don’t be late, corpse.'
      });

    // Where to post
    const announcementsChannelId = config.channels?.announcements;
    const targetChannelId = announcementsChannelId || interaction.channelId;

    await interaction.deferReply({ ephemeral: true });

    try {
      const channel = await client.channels.fetch(targetChannelId);
      if (!channel) {
        throw new Error('Announcements channel not found.');
      }

      await channel.send({
        embeds: [embed],
        files: [file]
      });

      await interaction.editReply({
        content: `Posted your event in <#${targetChannelId}>.`
      });
    } catch (err) {
      console.error('[announce] Failed to post announcement:', err);
      await interaction.editReply({
        content:
          'Tch. I couldn’t post the announcement. Check my permissions in the announcements channel.'
      });
    }
  }
};
