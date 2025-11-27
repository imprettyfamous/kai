// commands/setmasteries.js
const { SlashCommandBuilder } = require('discord.js');
const config = require('../config.json');
const { getLadder, saveLadder } = require('../helpers/ladder');

const MASTERIES_CANONICAL = [
  'Weapon Master',
  'Taijutsu',
  'Medical',
  'Fire',
  'Water',
  'Wind',
  'Earth',
  'Lightning',
  'Bubble',
  'Fan',
  'Gentle Fist',
  'Genjutsu'
  // add/remove as needed
];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setmasteries')
    .setDescription('Admin: manually set a user’s registered masteries.')
    .addUserOption(opt =>
      opt.setName('user')
        .setDescription('The user whose masteries you want to change.')
        .setRequired(true)
    )
    .addStringOption(opt =>
      opt.setName('first')
        .setDescription('First mastery (canonical).')
        .setRequired(true)
        .addChoices(
          ...MASTERIES_CANONICAL.map(m => ({ name: m, value: m }))
        )
    )
    .addStringOption(opt =>
      opt.setName('second')
        .setDescription('Second mastery (canonical).')
        .setRequired(true)
        .addChoices(
          ...MASTERIES_CANONICAL.map(m => ({ name: m, value: m }))
        )
    ),

  async execute(interaction, client) {
    // permission check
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
    const first = interaction.options.getString('first', true);
    const second = interaction.options.getString('second', true);

    const ladder = getLadder();
    let entry = ladder.entries.find(e => e.userId === target.id);

    if (!entry) {
      // if they somehow never registered, create them with 0/0 record
      entry = {
        userId: target.id,
        masteries: [first, second],
        wins: 0,
        losses: 0,
        rank: null
      };
      ladder.entries.push(entry);
    } else {
      entry.masteries = [first, second];
    }

    saveLadder(ladder);

    return interaction.reply({
      content: `Updated **${target.username}**'s masteries to **${first}** and **${second}**.`,
      ephemeral: true
    });
  }
};
