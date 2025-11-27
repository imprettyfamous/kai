// index.js
require('dotenv').config();

const fs = require('fs');
const path = require('path');
const {
  Client,
  Collection,
  GatewayIntentBits,
  Partials,
  Events,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  REST,
  Routes,
  AttachmentBuilder,
  EmbedBuilder,
  ChannelType
} = require('discord.js');


const config = require('./config.json');

const {
  updateRegistryEntry,
  getLadder,
  saveLadder
} = require('./helpers/ladder');

const { refreshRankLedger } = require('./helpers/rankLedger');

const {
  getChallengeStore,
  saveChallengeStore,
  getOpenTicketForUser,
  createChallengeTicket
} = require('./helpers/challenges');


// 48 hours in ms
const AUTO_FORFEIT_MS = 48 * 60 * 60 * 1000;

// Keep closed tickets for 3 days
const TICKET_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;

// Sweep all open tickets and auto-forfeit any older than 48h
async function sweepExpiredChallenges(client) {
  const store = getChallengeStore();
  const now = Date.now();
  let changed = false;

  for (const ticket of store.tickets) {
    if (ticket.status !== 'open') continue;
    if (!ticket.createdAt) continue;
    if (now - ticket.createdAt < AUTO_FORFEIT_MS) continue;

    changed = true;

    const winnerId = ticket.challengerId; // challenger wins by default
    const loserId = ticket.opponentId;    // challenged forfeits
    const ladder = getLadder();
    const rankedRoleId = config.roles?.ranked;

    // Snapshot ranked IDs BEFORE changes (for role diff)
    const oldRankedIds = new Set(
      ladder.entries
        .filter(e => e.rank != null)
        .map(e => e.userId)
    );

    // Ensure entries exist
    let winnerEntry = ladder.entries.find(e => e.userId === winnerId);
    if (!winnerEntry) {
      winnerEntry = {
        userId: winnerId,
        masteries: [],
        wins: 0,
        losses: 0,
        rank: null
      };
      ladder.entries.push(winnerEntry);
    }

    let loserEntry = ladder.entries.find(e => e.userId === loserId);
    if (!loserEntry) {
      loserEntry = {
        userId: loserId,
        masteries: [],
        wins: 0,
        losses: 0,
        rank: null
      };
      ladder.entries.push(loserEntry);
    }

    const ladderFull =
      ladder.entries.filter(e => e.rank != null).length >= 8;

    // IMPORTANT: auto-forfeit → NO W/L CHANGE
    const wRank = winnerEntry.rank;
    const lRank = loserEntry.rank;

    if (wRank != null && lRank != null) {
      // Both ranked: if winner was worse-ranked (higher number), they swap
      if (wRank > lRank) {
        winnerEntry.rank = lRank;
        loserEntry.rank = wRank;
      }
    } else if (wRank == null && lRank != null) {
      // Unranked challenger "wins" over ranked defender (only meaningful if ladder full & defender is 7/8)
      if (ladderFull && (lRank === 7 || lRank === 8)) {
        winnerEntry.rank = lRank;
        loserEntry.rank = null;
      }
    }
    // ranked beats unranked in auto-forfeit: leave ranks as-is.

    saveLadder(ladder);

    // Snapshot ranked IDs AFTER changes
    const newRankedIds = new Set(
      ladder.entries
        .filter(e => e.rank != null)
        .map(e => e.userId)
    );

    // Sync ranked roles diff-only
    if (ticket.guildId && rankedRoleId) {
      const guild = await client.guilds.fetch(ticket.guildId).catch(() => null);
      if (guild) {
        const gained = [...newRankedIds].filter(id => !oldRankedIds.has(id));
        const lost = [...oldRankedIds].filter(id => !newRankedIds.has(id));

        for (const id of gained) {
          try {
            const member = await guild.members.fetch(id);
            if (!member.roles.cache.has(rankedRoleId)) {
              await member.roles.add(rankedRoleId);
            }
          } catch (err) {
            console.warn(
              `[auto-forfeit] Failed to add ranked role for ${id}:`,
              err.message
            );
          }
        }

        for (const id of lost) {
          try {
            const member = await guild.members.fetch(id);
            if (member.roles.cache.has(rankedRoleId)) {
              await member.roles.remove(rankedRoleId);
            }
          } catch (err) {
            console.warn(
              `[auto-forfeit] Failed to remove ranked role for ${id}:`,
              err.message
            );
          }
        }
      }
    }

    // Refresh Rank Ledger
    await refreshRankLedger(client).catch(err => {
      console.warn('[auto-forfeit] Failed to refresh rank ledger:', err.message);
    });

    // Mark ticket as auto-forfeited
    ticket.status = 'auto_forfeit';
    ticket.winnerId = winnerId;
    ticket.resolvedAt = Date.now();

    // Announce in guild channel
    if (ticket.guildId && ticket.channelId) {
      try {
        const guild = await client.guilds.fetch(ticket.guildId);
        const channel = await guild.channels.fetch(ticket.channelId);

        const rankLedgerChannelId = config.channels?.rankLedger;
        const ledgerText = rankLedgerChannelId
          ? `<#${rankLedgerChannelId}>`
          : 'the rank ledger';

        await channel.send({
          content:
            `**CHALLENGE EXPIRED ⏳**\n` +
            `<@${ticket.opponentId}> failed to defend their spot within **48 hours**.\n` +
            `<@${ticket.challengerId}> claims the victory by default.\n` +
            `View the updated ${ledgerText}.`
        });
      } catch (err) {
        console.warn('[auto-forfeit] Failed to announce in guild:', err.message);
      }
    }
  }

  // ── PRUNE OLD CLOSED TICKETS ─────────────────────────────
  const cutoff = now - TICKET_RETENTION_MS;

  const beforeCount = store.tickets.length;
  store.tickets = store.tickets.filter(t => {
    // Always keep open tickets
    if (t.status === 'open') return true;

    // If no resolvedAt, keep (just in case)
    if (!t.resolvedAt) return true;

    // Keep closed tickets newer than cutoff
    return t.resolvedAt >= cutoff;
  });

  if (store.tickets.length !== beforeCount) {
    changed = true;
    console.log(
      `[auto-forfeit] Pruned challenge history: ${beforeCount} → ${store.tickets.length}`
    );
  }

  if (changed) {
    saveChallengeStore(store);
  }
}


// Kick off the sweep on an interval
function startAutoForfeitScheduler(client) {
  const RUN_EVERY_MS = 60 * 60 * 1000; // once per hour

  const run = () =>
    sweepExpiredChallenges(client).catch(err =>
      console.warn('[auto-forfeit] sweep error:', err)
    );

  // run immediately on startup…
  run();
  // …then every hour
  setInterval(run, RUN_EVERY_MS);
}


// ───────────────────────────────────────────────
// Client setup
// ───────────────────────────────────────────────

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildMembers
  ],
  partials: [Partials.Channel, Partials.Message, Partials.User]
});

client.commands = new Collection();

// ───────────────────────────────────────────────
// Load slash commands from ./commands
// ───────────────────────────────────────────────

const commandsPath = path.join(__dirname, 'commands');
const commandFiles = fs
  .readdirSync(commandsPath)
  .filter(file => file.endsWith('.js'));

const commandDataForRegistration = [];

for (const file of commandFiles) {
  const command = require(path.join(commandsPath, file));
  if (command.data && command.execute) {
    client.commands.set(command.data.name, command);
    commandDataForRegistration.push(command.data.toJSON());
  } else {
    console.warn(`[WARN] Command file ${file} is missing "data" or "execute".`);
  }
}

// ───────────────────────────────────────────────
// Register commands when Kai is ready
// ───────────────────────────────────────────────

async function registerSlashCommands() {
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

  try {
    console.log(
      `Registering ${commandDataForRegistration.length} slash command(s) for guild ${config.guildId}...`
    );

    await rest.put(
      Routes.applicationGuildCommands(config.clientId, config.guildId),
      { body: commandDataForRegistration }
    );

    console.log('Slash commands registered successfully.');
  } catch (error) {
    console.error('Error registering slash commands:', error);
  }
}

client.once(Events.ClientReady, async c => {
  console.log(`Kai is online as ${c.user.tag}`);
  await registerSlashCommands();
  startAutoForfeitScheduler(client);
});


// ───────────────────────────────────────────────
// Interaction handling
// ───────────────────────────────────────────────

client.on(Events.InteractionCreate, async interaction => {
  try {
    // ── Slash commands (/adminpost, etc.)
    if (interaction.isChatInputCommand()) {
      const command = client.commands.get(interaction.commandName);
      if (!command) return;

      await command.execute(interaction, client);
      return;
    }

    // ── Buttons (registry, challenges, bounties, etc.)
    if (interaction.isButton()) {
      // Rogue registry button → open modal
      if (interaction.customId === 'rogue_register_button') {
        const modal = new ModalBuilder()
          .setCustomId('rogue_register_modal')
          .setTitle('Rogue Registration');

        const mastery1 = new TextInputBuilder()
          .setCustomId('mastery_one')
          .setLabel('First Mastery')
          .setPlaceholder('e.g., Medical, Fire, Weapon Master')
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        const mastery2 = new TextInputBuilder()
          .setCustomId('mastery_two')
          .setLabel('Second Mastery')
          .setPlaceholder('e.g., Lightning, Earth, Taijutsu')
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        modal.addComponents(
          new ActionRowBuilder().addComponents(mastery1),
          new ActionRowBuilder().addComponents(mastery2)
        );

        await interaction.showModal(modal);
        return;
      }

      // Future:
      // if (interaction.customId.startsWith('challenge_')) { ... }
      // if (interaction.customId.startsWith('bounty_claim_')) { ... }

      return;
    }

    // ── Modals (form submissions)
    if (interaction.isModalSubmit()) {
      // Rogue registry modal
      if (interaction.customId === 'rogue_register_modal') {
        const masteryOne = interaction.fields
        .getTextInputValue('mastery_one')
        .trim();
        const masteryTwo = interaction.fields
        .getTextInputValue('mastery_two')
        .trim();

        // updated helper now returns { entry, created }
        const { entry, created } = updateRegistryEntry(
        interaction.user.id,
        masteryOne,
        masteryTwo
        );

        // use the normalized, canonical names for display
        const [canon1, canon2] = entry.masteries;

        await interaction.reply({
        content: created
            ? `Registered you with masteries **${canon1}** and **${canon2}**.`
            : `Updated your masteries to **${canon1}** and **${canon2}**.\n` +
            `Record: **${entry.wins}-${entry.losses}**, Rank: ${entry.rank ?? 'Unranked'}.`,
        ephemeral: true
        });
        return;
      }

      // Future: modals for challenge result confirmations, bounty proof notes, etc.
      return;
    }
  } catch (err) {
    console.error('Interaction error:', err);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: 'Kai stumbled on that one. Try again in a moment.',
        ephemeral: true
      });
    }
  }
});




// ───────────────────────────────────────────────
// Message listener for @Kai chat commands + DMs
// ───────────────────────────────────────────────
client.on(Events.MessageCreate, async message => {
  try {
    // Ignore bots / system messages
    if (message.author.bot) return;

    // ── DM HANDLING: challenge result reporting ───────────────────────
    if (message.channel.type === ChannelType.DM) {
      const userId = message.author.id;
      const contentLower = message.content.toLowerCase();

      const store = getChallengeStore();
      const ticket = store.tickets.find(
        t =>
          t.status === 'open' &&
          (t.challengerId === userId || t.opponentId === userId)
      );

      if (!ticket) {
        // No open ticket for this user
        return message.reply(
          `I don’t see any open challenge for you right now. Your opponent must've submitted first.\n` +
          `Finish your fights *before* bragging.`
        );
      }

      // Determine mode: win / loss / forfeit
      let mode = null;
      if (contentLower.includes('i forfeit')) {
        mode = 'forfeit';
      } else if (contentLower.includes('i won')) {
        mode = 'won';
      } else if (contentLower.includes('i lost')) {
        mode = 'lost';
      }

      if (!mode) {
        return message.reply(
          `BAKA! Tell me clearly what happened.\n` +
          `Say **"I won"**, **"I lost"**, or **"I forfeit"**.\n` +
          `You can attach a screenshot with your message too.`
        );
      }

      const otherId =
        userId === ticket.challengerId
          ? ticket.opponentId
          : ticket.challengerId;

      let winnerId = null;
      let loserId = null;
      let isForfeit = false;

      if (mode === 'won') {
        winnerId = userId;
        loserId = otherId;
      } else if (mode === 'lost') {
        winnerId = otherId;
        loserId = userId;
      } else if (mode === 'forfeit') {
        isForfeit = true;
        winnerId = otherId;
        loserId = userId;
      }

      if (!winnerId || !loserId) {
        return message.reply(
          `BAKA! Your story makes no sense.\n` +
          `Try again with **"I won"**, **"I lost"**, or **"I forfeit"**.`
        );
      }

      // ── Apply match result to ladder + roles + ledger ───────────────
      const ladder = getLadder();
      const rankedRoleId = config.roles?.ranked;

      // Snapshot ranked IDs BEFORE changes (for role diff)
      const oldRankedIds = new Set(
        ladder.entries
          .filter(e => e.rank != null)
          .map(e => e.userId)
      );

      // Ensure entries exist
      let winnerEntry = ladder.entries.find(e => e.userId === winnerId);
      if (!winnerEntry) {
        winnerEntry = {
          userId: winnerId,
          masteries: [],
          wins: 0,
          losses: 0,
          rank: null
        };
        ladder.entries.push(winnerEntry);
      }

      let loserEntry = ladder.entries.find(e => e.userId === loserId);
      if (!loserEntry) {
        loserEntry = {
          userId: loserId,
          masteries: [],
          wins: 0,
          losses: 0,
          rank: null
        };
        ladder.entries.push(loserEntry);
      }

      const ladderFull =
        ladder.entries.filter(e => e.rank != null).length >= 8;

      // Only update W/L if not a forfeit
      if (!isForfeit) {
        winnerEntry.wins = (winnerEntry.wins || 0) + 1;
        loserEntry.losses = (loserEntry.losses || 0) + 1;
      }

      // Rank adjustments:
      const wRank = winnerEntry.rank;
      const lRank = loserEntry.rank;

      if (wRank != null && lRank != null) {
        // Both ranked: if winner was worse-ranked (higher number), they swap
        if (wRank > lRank) {
          winnerEntry.rank = lRank;
          loserEntry.rank = wRank;
        }
        // If winner was already higher (better rank), no change
      } else if (wRank == null && lRank != null) {
        // Unranked beat ranked (allowed only vs #7/#8 when full)
        if (ladderFull && (lRank === 7 || lRank === 8)) {
          winnerEntry.rank = lRank;
          loserEntry.rank = null;
        }
      }
      // ranked beat unranked → rank stays as-is

      saveLadder(ladder);

      // Snapshot ranked IDs AFTER changes
      const newRankedIds = new Set(
        ladder.entries
          .filter(e => e.rank != null)
          .map(e => e.userId)
      );

      // Sync ranked role diff-only (like /setrank)
      if (ticket.guildId && rankedRoleId) {
        const guild = await client.guilds.fetch(ticket.guildId).catch(() => null);
        if (guild) {
          const gained = [...newRankedIds].filter(id => !oldRankedIds.has(id));
          const lost = [...oldRankedIds].filter(id => !newRankedIds.has(id));

          for (const id of gained) {
            try {
              const member = await guild.members.fetch(id);
              if (!member.roles.cache.has(rankedRoleId)) {
                await member.roles.add(rankedRoleId);
              }
            } catch (err) {
              console.warn(
                `[challenge-result] Failed to add ranked role for ${id}:`,
                err.message
              );
            }
          }

          for (const id of lost) {
            try {
              const member = await guild.members.fetch(id);
              if (member.roles.cache.has(rankedRoleId)) {
                await member.roles.remove(rankedRoleId);
              }
            } catch (err) {
              console.warn(
                `[challenge-result] Failed to remove ranked role for ${id}:`,
                err.message
              );
            }
          }
        }
      }

      // Refresh Rank Ledger
      refreshRankLedger(client).catch(err => {
        console.warn('[challenge-result] Failed to refresh rank ledger:', err.message);
      });

      // Close ticket with status
      ticket.status = isForfeit ? 'forfeit' : 'resolved';
      ticket.winnerId = winnerId;
      ticket.resolvedAt = Date.now();
      saveChallengeStore(store);

      // Announce in guild channel (embed + optional proof image)
if (ticket.guildId && ticket.channelId) {
  try {
    const guild = await client.guilds.fetch(ticket.guildId);
    const channel = await guild.channels.fetch(ticket.channelId);

    const rankLedgerChannelId = config.channels?.rankLedger;
    const ledgerText = rankLedgerChannelId
      ? `<#${rankLedgerChannelId}>`
      : 'the rank ledger';

    const winnerMention = `<@${winnerId}>`;
    const loserMention = `<@${loserId}>`;

    // Title & description (supports forfeit)
    const embed = new EmbedBuilder()
      .setColor(0x000000)
      .setTitle(isForfeit ? 'CHALLENGE OVER 🥀 (FORFEIT)' : 'CHALLENGE OVER 🥀')
      .setDescription(
        isForfeit
          ? `${loserMention} **forfeited** to ${winnerMention}.\n\nCheck ${ledgerText} for updated rankings.`
          : `${winnerMention} **defeated** ${loserMention}.\n\nCheck ${ledgerText} for updated rankings.`
      )
      .setTimestamp(Date.now());

    // If screenshot was included in DM response, forward it
    const proofAttachment = message.attachments.first();

    if (proofAttachment) {
      embed.setImage('attachment://proof.png');

      await channel.send({
        embeds: [embed],
        files: [
          {
            attachment: proofAttachment.url,
            name: 'proof.png'
          }
        ]
      });
    } else {
      await channel.send({
        embeds: [embed]
      });
    }
  } catch (err) {
    console.warn('[challenge-result] Failed to announce in guild:', err.message);
  }
}

      if (isForfeit) {
        await message.reply(
          `Fine. I marked your forfeiture.\n` +
          `Your record is untouched, but your rank is not.\n` +
          `If you don't fight, you don't deserve your rank...`
        );
      } else {
        await message.reply(
          `Fine. I recorded the result. 昆虫.`
        );
      }

      return;
    }

    // ── GUILD MESSAGES: @Kai commands ─────────────────────────────────
    // Only react if Kai is mentioned
    if (!message.mentions.has(client.user)) return;

    const rogueRegistryChannelId = config.channels?.rogueRegistry;
    const registryName = rogueRegistryChannelId
      ? `<#${rogueRegistryChannelId}>`
      : 'the Rogue Registry channel';

    // Strip Kai's mention out of the content for easier parsing
    const raw = message.content;
    const botMentionVariants = [
      `<@${client.user.id}>`,
      `<@!${client.user.id}>`
    ];
    let cleaned = raw;
    for (const m of botMentionVariants) {
      cleaned = cleaned.replace(m, '');
    }
    cleaned = cleaned.trim();
    const lower = cleaned.toLowerCase();

    // Find any user mentioned besides Kai → this will be "target" where needed
    const otherMentions = message.mentions.users.filter(
      u => u.id !== client.user.id
    );
    const targetUser = otherMentions.first() || message.author;

    // Helper: look up ladder entry
    const ladder = getLadder();
    const findEntry = userId =>
      ladder.entries.find(e => e.userId === userId) || null;

    // ───────────────────────────────────────────────────────────────
    // Challenge detection: "@Kai I challenge @Opponent"
    // ───────────────────────────────────────────────────────────────
    if (lower.includes('challenge')) {
      const opponent = otherMentions.first();
      if (!opponent) {
        return message.reply(
          'とても単純な心 😪 If you want to challenge someone, mention them!\n' +
          '`@Kai I challenge @Opponent`'
        );
      }

      const challenger = message.author;
      const challengerEntry = findEntry(challenger.id);
      const opponentEntry = findEntry(opponent.id);

      // Check registration
      if (!challengerEntry || challengerEntry.masteries.length === 0) {
        return message.reply(
          `バカ!! ${challenger}! You aren’t even registered.\n` +
          `Go to ${registryName} and fix that BEFORE seeking your own death.`
        );
      }

      if (!opponentEntry || opponentEntry.masteries.length === 0) {
        return message.reply(
          `Hmph. ${opponent} isn’t registered.\n` +
          `Tell them to stop being useless and register at ${registryName}.`
        );
      }

      const challengerRank = challengerEntry.rank;
      const opponentRank = opponentEntry.rank;
      const ladderFull =
        ladder.entries.filter(e => e.rank != null).length >= 8;

      // Check if either already has an open ticket
      const challengerTicket = getOpenTicketForUser(challenger.id);
      const opponentTicket = getOpenTicketForUser(opponent.id);

      if (challengerTicket) {
        return message.reply(
          `何!? 🤨 You already have a pending challenge!\n` +
          `Finish that one before starting another, pig.`
        );
      }

      if (opponentTicket) {
        return message.reply(
          `${opponent} is already in an active challenge 🤨.\n` +
          `Perhaps you should improve your speed before you improve your ego?`
        );
      }

      // ─────────────────────────────
      // Case 1: Ranked → Ranked
      // ─────────────────────────────
      if (challengerRank != null && opponentRank != null) {

        // Rank #1 cannot challenge anyone
        if (challengerRank === 1) {
          return message.reply(
            `BAKA! You're already **#1**.\n` +
            `You think there's something ABOVE YOU??`
          );
        }

        // Can't challenge downward or self
        if (opponentRank >= challengerRank) {
          return message.reply(
            `BAKA! You can ONLY challenge people AHEAD of you!\n` +
            `You're **#${challengerRank}**, they're **#${opponentRank}**.`
          );
        }

        // Can't challenge more than 2 spots ahead
        const diff = challengerRank - opponentRank;
        if (diff > 2) {
          return message.reply(
            `ABSOLUTELY NOT.\n` +
            `You can only challenge up to **2 spots ahead**.\n` +
            `#${challengerRank} cannot jump all the way to #${opponentRank}.`
          );
        }

        // valid ranked→ranked challenge, fall through to ticket creation
      }

      // ─────────────────────────────
      // Case 2: Unranked → Ranked (ladder full)
      // ─────────────────────────────
      if (challengerRank == null && opponentRank != null) {

        if (!ladderFull) {
          return message.reply(
            `The ladder isn't full yet, BAKA!\n` +
            `Unranked corpses can't challenge until all **8 spots** are taken.`
          );
        }

        if (opponentRank !== 7 && opponentRank !== 8) {
          return message.reply(
            `BAKA! Unranked members may ONLY challenge **#7 or #8**.\n` +
            `${opponent} is **#${opponentRank}**. Try again when you're worthy.`
          );
        }

        // valid unranked→ranked challenge, fall through
      }

      // ─────────────────────────────
      // Case 3: Ranked → Unranked
      // ─────────────────────────────
      if (challengerRank != null && opponentRank == null) {
        return message.reply(
          `BAKA! Ranked members **cannot** challenge unranked nobodies.\n` +
          `They must climb onto the ladder FIRST.`
        );
      }

      // ─────────────────────────────
      // Case 4: Unranked → Unranked
      // ─────────────────────────────
      if (challengerRank == null && opponentRank == null) {
        return message.reply(
          `Two unranked corpses fighting accomplishes NOTHING.\n` +
          `Register → challenge #7 or #8 → THEN talk to me.`
        );
      }

      // If we got here, challenge is valid → create ticket + embed
      const challengerRankLabel =
        challengerEntry.rank != null ? `#${challengerEntry.rank}` : 'Unranked';
      const opponentRankLabel =
        opponentEntry.rank != null ? `#${opponentEntry.rank}` : 'Unranked';

      const challengerLine =
        `**${challengerRankLabel} ${challenger}**\n` +
        `[ (${challengerEntry.wins}-${challengerEntry.losses}) | ` +
        `${(challengerEntry.masteries && challengerEntry.masteries.join(', ')) || 'No masteries'} ]`;

      const opponentLine =
        `**${opponentRankLabel} ${opponent}**\n` +
        `[ (${opponentEntry.wins}-${opponentEntry.losses}) | ` +
        `${(opponentEntry.masteries && opponentEntry.masteries.join(', ')) || 'No masteries'} ]`;

      const file = new AttachmentBuilder(
        path.join(__dirname, 'assets', 'yogai_challenge.gif')
      ).setName('yogai_challenge.gif');

      const embed = new EmbedBuilder()
        .setTitle('CHALLENGE RECEIVED 🐦‍⬛')
        .setDescription(`${challengerLine}\n\n**vs.**\n\n${opponentLine}`)
        .setColor(0x000000)
        .setImage('attachment://yogai_challenge.gif');

      const challengeMsg = await message.channel.send({
        embeds: [embed],
        files: [file]
      });

      // Store ticket
      createChallengeTicket({
        challengerId: challenger.id,
        opponentId: opponent.id,
        guildId: message.guild.id,
        channelId: message.channel.id,
        messageId: challengeMsg.id
      });

      // DM both players
      const dmInstructions =
        `A Yogai challenge has been issued:\n` +
        `${challenger.username} vs ${opponent.username}.\n\n` +
        `When your match is finished, reply **here in DM** with:\n` +
        `• **"I won"** if *you* won\n` +
        `• **"I lost"** if you lost\n` +
        `• **"I forfeit"** if you refuse the fight (no loss, but you lose your rank)\n` +
        `You can attach a screenshot with your message if you want proof.\n\n` +
        `If you both stay silent like cowards, I decide what happens.`;

      try {
        const cUser = await client.users.fetch(challenger.id);
        await cUser.send(dmInstructions);
      } catch (_) {}

      try {
        const oUser = await client.users.fetch(opponent.id);
        await oUser.send(dmInstructions);
      } catch (_) {}

      // Acknowledge in channel
      return message.reply(
        `Fine. Challenge registered.\n` +
        `Don’t run away now...😈`
      );
    }

    // ── Record queries: "@Kai what's my record" / "wins/losses" ────────
    if (
      lower.includes('record') ||
      lower.includes('wins') ||
      lower.includes('losses')
    ) {
      const entry = findEntry(targetUser.id);

      if (!entry) {
        return message.reply(
          `I don't have any ladder info for ${targetUser} yet.\n` +
          `They should register in ${registryName} first.`
        );
      }

      const wins = entry.wins ?? 0;
      const losses = entry.losses ?? 0;
      const rankPart =
        entry.rank != null ? `, ranked **#${entry.rank}**` : ', currently unranked';

      return message.reply(
        `${targetUser} currently has a record of **${wins}-${losses}**${rankPart}.`
      );
    }

    // ── Mastery queries: "@Kai what are my masteries" ─────────────────
    if (lower.includes('mastery') || lower.includes('masteries')) {
      const entry = findEntry(targetUser.id);

      if (!entry || !entry.masteries || entry.masteries.length === 0) {
        if (targetUser.id === message.author.id) {
          return message.reply(
            `I don't have your masteries on file yet.\n` +
            `Use the button in ${registryName} to register.`
          );
        } else {
          return message.reply(
            `I don't have masteries recorded for ${targetUser} yet.\n` +
            `They'll need to register in ${registryName}.`
          );
        }
      }

      const masteries = entry.masteries.join(' / ');

      if (targetUser.id === message.author.id) {
        return message.reply(
          `Your registered masteries are: **${masteries}**.`
        );
      } else {
        return message.reply(
          `${targetUser}'s registered masteries are: **${masteries}**.`
        );
      }
    }

    // ── Rank queries: "@Kai is @user ranked?" / "what rank is @user" ──
    if (
      lower.includes('rank') ||
      lower.includes('ranked') ||
      lower.includes('position')
    ) {
      const entry = findEntry(targetUser.id);

      if (!entry) {
        return message.reply(
          `${targetUser} isn't even registered, BAKA!\n` +
          `Tell them to go to ${registryName} and stop wasting my time.`
        );
      }

      const wins = entry.wins ?? 0;
      const losses = entry.losses ?? 0;

      if (entry.rank == null) {
        return message.reply(
          `${targetUser} is **UNRANKED** (${wins}-${losses}).\n` +
          `If they want to join the ladder, they can challenge #7 or #8 when the ledger is full.\n` +
          `Check <#${config.channels.rankLedger}> to see Yogai’s best.`
        );
      }

      return message.reply(
        `${targetUser} is **#${entry.rank}** in Yogai (${wins}-${losses}).\n` +
        `Check <#${config.channels.rankLedger}> to see the full hierarchy — if your eyes can handle it.`
      );
    }

    // If Kai was pinged but we didn't recognize the intent, give a tiny hint
    return message.reply(
      `死んだ脳, ${message.author} 🤨.\n` +
      `You can ask about **records**, **masteries**, **rank**, or say **"I challenge @opponent"**.`
    );
  } catch (err) {
    console.error('Message handler error:', err);
    if (!message.destroyed) {
      message
        .reply("Kai stumbled on that one. Try again in a moment.")
        .catch(() => {});
    }
  }
});




// ───────────────────────────────────────────────
// Login
// ───────────────────────────────────────────────

client.login(process.env.DISCORD_TOKEN);
