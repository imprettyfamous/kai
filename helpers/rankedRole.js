// helpers/rankedRole.js
const config = require('../config.json');

/**
 * Syncs the ranked role so that:
 *  - Everyone with rank != null in ladder.entries HAS the role
 *  - Everyone else does NOT have the role
 */
async function syncRankedRoles(guild, ladder) {
  const rankedRoleId = config.roles?.ranked;
  if (!rankedRoleId) return;
  if (!guild) return;

  const entries = ladder.entries || [];

  // userIds that SHOULD have the ranked role
  const shouldHave = new Set(
    entries
      .filter(e => e.rank != null)
      .map(e => e.userId)
  );

  try {
    // Fetch all members so our view is complete
    const members = await guild.members.fetch();

    for (const member of members.values()) {
      const hasRole = member.roles.cache.has(rankedRoleId);
      const should = shouldHave.has(member.id);

      if (should && !hasRole) {
        try {
          await member.roles.add(rankedRoleId);
        } catch (err) {
          console.warn(
            '[syncRankedRoles] Failed to ADD ranked role to',
            member.id,
            err.message
          );
        }
      } else if (!should && hasRole) {
        try {
          await member.roles.remove(rankedRoleId);
        } catch (err) {
          console.warn(
            '[syncRankedRoles] Failed to REMOVE ranked role from',
            member.id,
            err.message
          );
        }
      }
    }
  } catch (err) {
    console.warn('[syncRankedRoles] Failed to fetch guild members:', err.message);
  }
}

module.exports = { syncRankedRoles };
