const { createParsePlayerRank } = require("./playerRank/parsePlayerRank");

const PUBG_API_KEY = process.env.PUBG_API_KEY;

const { parsePlayerRank, getPlayerExtras, resolvePlayerBatch, getPlayerProfile } = createParsePlayerRank({
  pubgApiKey: PUBG_API_KEY,
});

module.exports = {
  parsePlayerRank,
  getPlayerExtras,
  resolvePlayerBatch,
  getPlayerProfile,
};
