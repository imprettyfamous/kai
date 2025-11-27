// commands/setrecord.js
const { SlashCommandBuilder } = require('discord.js');
const config = require('../config.json');
const { getLadder, saveLadder } = require('../helpers/ladder');
const { refreshRankLedger } = require('../helpers/rankLedger');

function parseDeltaOrAbsolute(input, current, fieldName) {
  if (input == null) return current; // option omitted
  const trimmed = input.trim();
  if (trimmed === '') return current; // blank -> keep

  // +N or -N
  if (/^[+-]\d+$/.test(trimmed)) {
    const delta = parseInt(trimmed, 10);
    const result = current + delta;
    return Math.max(0, result); // clamp to 0, no negative records
  }

  // N (absolute)
  if (/^\d+$/.test(trimmed)) {
    return parseInt(trimmed, 10);
  }

  // invalid format
  throw new Error(
    `Invalid ${fieldName} value "${input}". Use a number (e.g. 6) or +N / -N (e.g. +1, -1).`
  );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setrecord')
    .setDescription('Admin: manually set or adjust a user’s win/loss record.')
    .addUserOption(opt =>
      opt.setName('user')
        .setDescription('The user whose record you want to change.')
        .setRequired(true)
    )
    .addStringOption(opt =>
      opt.setName('wins')
        .setDescription('New wins (e.g. "6") or delta (e.g. "+1", "-1"). Leave blank to keep.')
        .setRequired(false)
    )
    .addStringOption(opt =>
      opt.setName('losses')
        .setDescription('New losses (e.g. "2") or delta (e.g. "+1", "-1"). Leave blank to keep.')
        .setRequired(false)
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
    const winsInput = interaction.options.getString('wins');
    const lossesInput = interaction.options.getString('losses');

    const ladder = getLadder();
    let entry = ladder.entries.find(e => e.userId === target.id);

    if (!entry) {
      entry = {
        userId: target.id,
        masteries: [],
        wins: 0,
        losses: 0,
        rank: null
      };
      ladder.entries.push(entry);
    }

    const oldWins = entry.wins || 0;
    const oldLosses = entry.losses || 0;

    let newWins, newLosses;

    try {
      newWins = parseDeltaOrAbsolute(winsInput, oldWins, 'wins');
      newLosses = parseDeltaOrAbsolute(lossesInput, oldLosses, 'losses');
    } catch (err) {
      return interaction.reply({
        content: err.message,
        ephemeral: true
      });
    }

    entry.wins = newWins;
    entry.losses = newLosses;

    saveLadder(ladder);

    // 🔁 Refresh the Rank Ledger message (if it exists)
    if (client) {
      refreshRankLedger(client).catch(err => {
        console.warn('[setrecord] Failed to refresh rank ledger:', err.message);
      });
    }

    // Build a little summary of what happened
    const winsChange =
      winsInput == null || winsInput.trim() === ''
        ? 'wins unchanged'
        : `wins → **${newWins}**`;
    const lossesChange =
      lossesInput == null || lossesInput.trim() === ''
        ? 'losses unchanged'
        : `losses → **${newLosses}**`;

    return interaction.reply({
      content:
        `Updated **${target.username}**'s record to **${newWins}-${newLosses}**.\n` +
        `(${winsChange}, ${lossesChange})`,
      ephemeral: true
    });
  }
};
