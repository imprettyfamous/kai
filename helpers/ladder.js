// helpers/ladder.js
const { loadJson, saveJson } = require('./json');

// simple normalization table
const MASTERY_MAP = {
  // Weapon Master
  'wm': 'Weapon Master',
  'weapon': 'Weapon Master',
  'weapons': 'Weapon Master',
  'weapon master': 'Weapon Master',

  // Taijutsu
  'tai': 'Taijutsu',
  'taijutsu': 'Taijutsu',

  // Medical
  'med': 'Medical',
  'medic': 'Medical',
  'medical': 'Medical',

  // Elementals (examples, expand as you like)
  'fire': 'Fire',
  'water': 'Water',
  'wind': 'Wind',
  'earth': 'Earth',

  'lightning': 'Lightning',
  'light': 'Lightning',

  // Specialty
  'bubble': 'Bubble',
  'bub': 'Bubble',
  'fan': 'Fan',
  'gf': 'Gentle Fist',
  'gentle': 'Gentle Fist',
  'gentle fist': 'Gentle Fist',
  'genjutsu': 'Genjutsu',
  'gen': 'Genjutsu',

  // None
  'none': 'None',
  'na': 'None',
  'n/a': 'None'
};

function normalizeMastery(raw) {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  // direct table hit
  if (MASTERY_MAP[cleaned]) return MASTERY_MAP[cleaned];

  // fall back to “title case” of whatever they wrote
  return cleaned
    .split(/\s+/)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function getLadder() {
  return loadJson('ladder.json', { entries: [] });
}

function saveLadder(data) {
  saveJson('ladder.json', data);
}

function updateRegistryEntry(userId, mastery1, mastery2) {
  const ladder = getLadder();
  let entry = ladder.entries.find(e => e.userId === userId);

  // was this a brand new entry?
  const created = !entry;

  const norm1 = normalizeMastery(mastery1);
  const norm2 = normalizeMastery(mastery2);

  if (!entry) {
    entry = {
      userId,
      masteries: [norm1, norm2],
      wins: 0,
      losses: 0,
      rank: null
    };
    ladder.entries.push(entry);
  } else {
    entry.masteries = [norm1, norm2];
    // wins/losses/rank unchanged
  }

  saveLadder(ladder);

  // 🔥 IMPORTANT: return an object with entry + created
  return { entry, created };
}

function getRankedEntries() {
  const ladder = getLadder();

  return ladder.entries
    .filter(e => typeof e.rank === 'number' && e.rank !== null)
    .sort((a, b) => a.rank - b.rank);
}


module.exports = {
  getLadder,
  saveLadder,
  updateRegistryEntry,
  normalizeMastery,
  getRankedEntries
};
