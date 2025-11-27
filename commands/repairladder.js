// commands/repairladder.js
const { SlashCommandBuilder } = require('discord.js');
const config = require('../config.json');
const { getLadder, saveLadder } = require('../helpers/ladder.js');
const { syncRankedRoles } = require('../helpers/rankedRole.js');
const { refreshRankLedger } = require('../helpers/rankLedger.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('repairladder')
    .setDescription(
      'Admin: normalize ladder ranks (1–8), sync ranked roles, and refresh the Rank Ledger.'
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

    await interaction.deferReply({ ephemeral: true });

    // ── Load current ladder ─────────────────────────────
    const ladder = getLadder();
    const entries = ladder.entries || [];

    // Collect currently ranked entries and sort by:
    // 1) existing rank
    // 2) wins (desc)
    // 3) losses (asc)
    const rankedEntries = entries
      .filter(e => e.rank != null)
      .sort((a, b) => {
        const ra = a.rank ?? Infinity;
        const rb = b.rank ?? Infinity;
        if (ra !== rb) return ra - rb;

        const wa = a.wins ?? 0;
        const wb = b.wins ?? 0;
        if (wa !== wb) return wb - wa;

        const la = a.losses ?? 0;
        const lb = b.losses ?? 0;
        return la - lb;
      });

    // Normalize: only top 8 get ranks 1..8, rest become null
    rankedEntries.forEach((e, idx) => {
      if (idx < 8) {
        e.rank = idx + 1;
      } else {
        e.rank = null;
      }
    });

    // Ensure everyone else has rank = null
    const rankedIds = new Set(rankedEntries.map(e => e.userId));
    for (const e of entries) {
      if (!rankedIds.has(e.userId)) {
        e.rank = null;
      }
    }

    // Save updated ladder
    saveLadder(ladder);

    // ── Sync ranked role with normalized ladder ─────────
    if (interaction.guild) {
      try {
        await syncRankedRoles(interaction.guild, ladder);
      } catch (err) {
        console.warn('[repairladder] Failed to sync ranked roles:', err.message);
      }
    }

    // ── Refresh Rank Ledger embed ───────────────────────
    try {
      await refreshRankLedger(client);
    } catch (err) {
      console.warn('[repairladder] Failed to refresh rank ledger:', err.message);
    }

    const currentlyRanked = ladder.entries.filter(e => e.rank != null).length;

    return interaction.editReply(
      `Rebuilt the ladder:\n` +
      `• Normalized ranks to #1–#${Math.min(8, currentlyRanked)}\n` +
      `• Synced the 🐦‍⬛ ranked role\n` +
      `• Refreshed the Rank Ledger embed`
    );
  }
};
