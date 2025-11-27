// helpers/challenge.js
const { loadJson, saveJson } = require('./json');

const TICKET_TTL_MS = 7 * 24 * 60 * 60 * 1000; // keep resolved tickets ~7 days

function pruneTickets(store) {
  const now = Date.now();
  store.tickets = store.tickets.filter(t => {
    if (t.status === 'open') return true;
    if (!t.resolvedAt) return true;
    return now - t.resolvedAt <= TICKET_TTL_MS;
  });
}

function getChallengeStore() {
  const store = loadJson('challenges.json', { tickets: [] });
  pruneTickets(store);
  return store;
}

function saveChallengeStore(store) {
  pruneTickets(store);
  saveJson('challenges.json', store);
}

function createChallengeTicket(data) {
  const store = getChallengeStore();
  store.tickets.push({
    id: Date.now().toString(),
    challengerId: data.challengerId,
    opponentId: data.opponentId,
    guildId: data.guildId,
    channelId: data.channelId,
    messageId: data.messageId,
    status: 'open',
    createdAt: Date.now(),
    winnerId: null,
    resolvedAt: null
  });
  saveChallengeStore(store);
}

function getOpenTicketForUser(userId) {
  const store = getChallengeStore();
  return store.tickets.find(
    t =>
      t.status === 'open' &&
      (t.challengerId === userId || t.opponentId === userId)
  );
}

module.exports = {
  getChallengeStore,
  saveChallengeStore,
  createChallengeTicket,
  getOpenTicketForUser
};
