// commands/setrank.js
const { SlashCommandBuilder } = require('discord.js');
const config = require('../config.json');
const { getLadder, saveLadder } = require('../helpers/ladder');
const { refreshRankLedger } = require('../helpers/rankLedger');


module.exports = {
  data: new SlashCommandBuilder()
    .setName('setrank')
    .setDescription('Admin: manually set a user’s rank (0 to unrank, 1–8 for top slots).')
    .addUserOption(opt =>
      opt.setName('user')
        .setDescription('The user whose rank you want to change.')
        .setRequired(true)
    )
    .addIntegerOption(opt =>
      opt.setName('rank')
        .setDescription('Rank number (0 to unrank, 1–8 for ladder).')
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(8)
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

    const target = interaction.options.getUser('user', true);
    const targetId = target.id;
    const newRank = interaction.options.getInteger('rank', true);
    const rankedRoleId = config.roles?.ranked;

    const ladder = getLadder();

    // Snapshot current ranked user IDs BEFORE changes
    const oldRankedIds = new Set(
      ladder.entries
        .filter(e => e.rank != null)
        .sort((a, b) => a.rank - b.rank)
        .map(e => e.userId)
    );

    // Ensure the target has an entry
    let entry = ladder.entries.find(e => e.userId === targetId);
    if (!entry) {
      entry = {
        userId: targetId,
        masteries: [],
        wins: 0,
        losses: 0,
        rank: null
      };
      ladder.entries.push(entry);
    }

    // Build list of currently ranked userIds sorted by rank
    let rankedIds = ladder.entries
      .filter(e => e.rank != null)
      .sort((a, b) => a.rank - b.rank)
      .map(e => e.userId);

    // Remove target from current ranking (if they’re in it)
    rankedIds = rankedIds.filter(id => id !== targetId);

    if (newRank > 0) {
      // Insert target at the desired position (0-based index)
      const insertIndex = Math.max(0, Math.min(newRank - 1, rankedIds.length));
      rankedIds.splice(insertIndex, 0, targetId);

      // Only keep top 8
      rankedIds = rankedIds.slice(0, 8);
    } else {
      // newRank = 0 → we just removed them from rankedIds above
      // and will compress ranks when we reassign below
    }

    // Apply ranks back to ladder entries
    ladder.entries.forEach(e => {
      const idx = rankedIds.indexOf(e.userId);
      if (idx === -1) {
        e.rank = null;
      } else {
        e.rank = idx + 1; // rank is 1-based
      }
    });

    saveLadder(ladder);

    // Snapshot new ranked IDs AFTER changes
    const newRankedIds = new Set(
      ladder.entries
        .filter(e => e.rank != null)
        .sort((a, b) => a.rank - b.rank)
        .map(e => e.userId)
    );

    // ── Sync ranked role diff-only ──────────────────────
    if (interaction.guild && rankedRoleId) {
      const guild = interaction.guild;

      const gained = [...newRankedIds].filter(id => !oldRankedIds.has(id));
      const lost = [...oldRankedIds].filter(id => !newRankedIds.has(id));

      console.log('[setrank] gained ranked role:', gained);
      console.log('[setrank] lost ranked role:', lost);

      for (const userId of gained) {
        try {
          const member = await guild.members.fetch(userId);
          if (!member.roles.cache.has(rankedRoleId)) {
            await member.roles.add(rankedRoleId);
          }
        } catch (err) {
          console.warn(
            `[setrank] Failed to add ranked role for userId ${userId}:`,
            err.message
          );
        }
      }

      for (const userId of lost) {
        try {
          const member = await guild.members.fetch(userId);
          if (member.roles.cache.has(rankedRoleId)) {
            await member.roles.remove(rankedRoleId);
          }
        } catch (err) {
          console.warn(
            `[setrank] Failed to remove ranked role for userId ${userId}:`,
            err.message
          );
        }
      }
    }

        // 🔁 Refresh the Rank Ledger message (no interaction context needed)
    if (client) {
      refreshRankLedger(client).catch(err => {
        console.warn('[setrank] Failed to refresh rank ledger:', err.message);
      });
    }
    
    // ── Build reply message ─────────────────────────────
    const updatedEntry = ladder.entries.find(e => e.userId === targetId);

    if (updatedEntry.rank == null) {
      return interaction.reply({
        content: `Unranked **${target.username}**.`,
        ephemeral: true
      });
    } else {
      return interaction.reply({
        content: `Set **${target.username}**'s rank to **#${updatedEntry.rank}**.`,
        ephemeral: true
      });
    }
  }
};
