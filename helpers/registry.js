//registry.js
const { loadJson, saveJson } = require('./json');

function getLadder() {
  return loadJson('ladder.json', { entries: [] });
}

function saveLadder(data) {
  saveJson('ladder.json', data);
}

function getEntry(userId) {
  const ladder = getLadder();
  let entry = ladder.entries.find(e => e.userId === userId);

  if (!entry) {
    entry = {
      userId,
      ninName: null,
      masteries: [],
      wins: 0,
      losses: 0,
      rank: null
    };
    ladder.entries.push(entry);
    saveLadder(ladder);
  }

  return entry;
}

function updateEntry(userId, ninName, m1, m2) {
  const ladder = getLadder();
  const entry = ladder.entries.find(e => e.userId === userId);

  if (!entry) {
    ladder.entries.push({
      userId,
      ninName,
      masteries: [m1, m2],
      wins: 0,
      losses: 0,
      rank: null
    });
  } else {
    entry.ninName = ninName;
    entry.masteries = [m1, m2];
    // W/L and Rank remain untouched
  }

  saveLadder(ladder);
}

module.exports = {
  getEntry,
  updateEntry
};
