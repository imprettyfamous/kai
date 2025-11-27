// helpers/rankLedger.js
const path = require('path');
const { AttachmentBuilder, EmbedBuilder } = require('discord.js');
const config = require('../config.json');
const { getRankedEntries } = require('./ladder');
const { getRankMessageMeta, saveRankMessageMeta } = require('./rankMessage');

/**
 * Build the current Rank Ledger embed + attachment based on ladder.json
 */
function buildRankLedgerMessage() {
  const ranked = getRankedEntries();

  let desc;
  if (!ranked.length) {
    desc = 'No ranked members yet';
  } else {
    desc = ranked
      .map(e => {
        const rank = e.rank;
        const userTag = `<@${e.userId}>`;
        const record = `${e.wins}-${e.losses}`;
        return `**#${rank}** — ${userTag} (${record})`;
      })
      .join('\n');
  }

  const file = new AttachmentBuilder(
    path.join(__dirname, '..', 'assets', 'yogai_ranks.gif')
  ).setName('yogai_ranks.gif');

  const embed = new EmbedBuilder()
    .setTitle('<:crow1:1442631293090267318> 夜骸 Rank Ledger')
    .setDescription(desc)
    .setImage('attachment://yogai_ranks.gif')
    .setColor(0x000000)
    .setFooter({ text: 'The upper 8 ranks of Yogai ~ 🐦‍⬛' });

  return { embed, file };
}

/**
 * Create or update the single Rank Ledger message.
 * Returns 'updated' if an existing message was edited,
 * 'created' if a new one was posted.
 */
async function refreshRankLedger(client) {
  const { embed, file } = buildRankLedgerMessage();
  const targetChannelId = config.channels?.rankLedger;

  if (!targetChannelId) {
    console.warn('[rankLedger] No rankLedger channel configured in config.json');
    return 'missing-channel';
  }

  const meta = getRankMessageMeta();

  try {
    const channel = await client.channels.fetch(targetChannelId);

    // Try editing existing message if we have meta
    if (meta.channelId && meta.messageId) {
      try {
        const existingChannel = await client.channels.fetch(meta.channelId);
        const msg = await existingChannel.messages.fetch(meta.messageId);

        await msg.edit({ embeds: [embed], files: [file] });
        return 'updated';
      } catch (err) {
        console.warn(
          '[rankLedger] Could not edit existing message, posting a new one...',
          err.message
        );
        // fall through to create new
      }
    }

    // No existing message or failed to fetch → post new
    const sent = await channel.send({
      embeds: [embed],
      files: [file]
    });

    saveRankMessageMeta({
      channelId: sent.channel.id,
      messageId: sent.id
    });

    return 'created';
  } catch (err) {
    console.error('[rankLedger] Failed to refresh ledger:', err);
    throw err;
  }
}

module.exports = {
  buildRankLedgerMessage,
  refreshRankLedger
};
