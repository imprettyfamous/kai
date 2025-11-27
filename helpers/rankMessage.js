// helpers/rankMessage.js
const { loadJson, saveJson } = require('./json');

function getRankMessageMeta() {
  return loadJson('rankMessage.json', {
    channelId: null,
    messageId: null
  });
}

function saveRankMessageMeta(meta) {
  saveJson('rankMessage.json', meta);
}

module.exports = {
  getRankMessageMeta,
  saveRankMessageMeta
};
