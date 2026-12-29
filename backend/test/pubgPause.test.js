const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { setRateLimited } = require("../modules/playerRank/state");
const { getLeaderboard } = require("../modules/getLeaderboard");
const { getSeasonCatalog } = require("../modules/getSeasonCatalog");
const { getPlayerProfile } = require("../modules/getPlayerRank");

const realFetch = globalThis.fetch;
let asked = 0;

before(() => {
  globalThis.fetch = async () => {
    asked += 1;
    return { ok: false, status: 429, statusText: "Too Many Requests", json: async () => ({}) };
  };
});
after(() => { globalThis.fetch = realFetch; });

// One 429 pauses the whole process. A caller that does not know about the pause
// keeps the key refused for everybody.
test("the boards, the season list and profiles all wait out the pause after a rate limit", async () => {
  setRateLimited();
  const accountId = `account.${"a".repeat(32)}`;
  for (const ask of [
    () => getLeaderboard({ platform: "pc-eu", gameMode: "squad-fpp", seasonId: "division.bro.official.pc-2018-44" }),
    () => getSeasonCatalog("steam"),
    () => getPlayerProfile("steam", accountId),
  ]) {
    await assert.rejects(ask(), (error) => error.status === 429);
  }
  assert.equal(asked, 0);
});
