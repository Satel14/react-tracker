const { test } = require("node:test");
const assert = require("node:assert/strict");

let player;
const rankPath = require.resolve("./getPlayerRank");
require.cache[rankPath] = { id: rankPath, filename: rankPath, loaded: true, exports: { parsePlayerRank: async () => ({ data: player }) } };

const { buildCardPng } = require("./getPlayerCard");

const draw = (platformUserHandle, matches = "723") => {
  player = {
    platformInfo: { platformUserHandle, platformSlug: "steam" },
    segments: [{ stats: { matchesPlayed: { displayValue: matches } } }],
    season: { rankedInfo: { label: "Gold 3", tier: "gold", currentRankPoint: 1972 } },
  };
  return buildCardPng({ platform: "steam", gameId: "anyone" });
};

const same = async (one, other) => (await draw(...one)).equals(await draw(...other));

// Without its font the card is drawn with no word on it, and nothing fails.
test("names and numbers are really drawn, Latin and Cyrillic", async () => {
  assert.equal(await same(["Ninja"], ["Nimja"]), false);
  assert.equal(await same(["Привіт"], ["Превіт"]), false);
  assert.equal(await same(["Ninja", "723"], ["Ninja", "728"]), false);
});

// The fonts of the host differ between a laptop and the server.
test("the card uses its own font and none of the host's", async () => {
  assert.equal(await same(["한"], ["국"]), true);
});
