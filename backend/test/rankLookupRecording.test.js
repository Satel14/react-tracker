const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const RAW_ID = `account.${"a".repeat(32)}`;
const RANKED = { label: "Gold 2", currentRankPoint: 2300, iconUrl: "/gold-2.webp" };
let handle;
let unanswered; // the parts of the profile PUBG did not send

// Before the controller loads, so that no lookup leaves the machine.
const rankPath = require.resolve("../modules/getPlayerRank");
require.cache[rankPath] = {
  id: rankPath,
  filename: rankPath,
  loaded: true,
  exports: {
    parsePlayerRank: async () => ({
      data: {
        platformInfo: { platformSlug: "steam", platformUserHandle: handle, avatarUrl: "data:image/svg+xml;utf8,x" },
        season: { rankedInfo: unanswered?.includes("ranked") ? null : RANKED },
        unanswered,
      },
    }),
  },
};
const { getPlayerData } = require("../controllers/player");
const { getRecentSearches, __setRecentSearchesPool } = require("../modules/recentSearches");

let statements;
let answer;

beforeEach(() => {
  statements = [];
  answer = async () => ({ rows: [] });
  handle = "Neo";
  unanswered = undefined;
  __setRecentSearchesPool({
    query: (text) => {
      statements.push(text.trim().split(/\s/)[0]);
      return answer(text);
    },
  });
});
afterEach(() => __setRecentSearchesPool(null));

const lookUp = async (body) => {
  const res = {
    status(code) { this.code = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await getPlayerData({ body: { platform: "steam", gameId: "Neo", ...body } }, res);
  return res;
};
const listed = async () => (await getRecentSearches(10)).map((item) => item.gameId);

test("a profile does not wait for the list to be saved", async () => {
  await getRecentSearches(10);
  answer = () => new Promise(() => {});

  const res = await Promise.race([lookUp(), new Promise((resolve) => setTimeout(resolve, 500, "still waiting"))]);

  assert.equal(res.body?.data?.data?.platformInfo?.platformUserHandle, "Neo");
  assert.deepEqual(await listed(), ["Neo"]);
});

test("a list that cannot be saved does not spoil the answer", async () => {
  answer = async () => { throw new Error("connection terminated"); };
  const res = await lookUp();
  assert.equal(res.code, 200);
  assert.equal(res.body.message, undefined);
  assert.ok(res.body.data.data);
});

test("what an overlay or an open page asks by itself is not a search", async () => {
  for (const source of ["overlay", "refresh"]) {
    const res = await lookUp({ source });
    assert.ok(res.body.data.data, "the numbers are answered as ever");
  }
  assert.deepEqual(statements, []);
  assert.deepEqual(await listed(), []);
});

test("everything else is one", async () => {
  for (const [index, source] of [undefined, null, "", "home", ["overlay"], 7].entries()) {
    handle = `Player${index}`;
    await lookUp({ gameId: handle, source });
    assert.equal((await listed())[0], handle, JSON.stringify(source));
  }
});

test("a player is listed by name, and not at all while the name is unknown", async () => {
  handle = RAW_ID;
  await lookUp({ gameId: RAW_ID });
  assert.deepEqual(await listed(), []);

  handle = "Trinity";
  await lookUp({ gameId: RAW_ID });
  assert.deepEqual(await listed(), ["Trinity"]);
});

// The home page shows a row without a rank as "Unranked".
test("a rank PUBG did not send does not replace the one in the list", async () => {
  const ranks = async () => (await getRecentSearches(10)).map((item) => [item.gameId, item.rankLabel]);
  await lookUp();

  unanswered = ["ranked"];
  const res = await lookUp();
  assert.ok(res.body.data.data.platformInfo, "the page still gets its answer");
  handle = "Trinity";
  await lookUp({ gameId: "Trinity" });
  assert.deepEqual(await ranks(), [["Neo", "Gold 2"]]);

  unanswered = ["season", "matches"];
  await lookUp({ gameId: "Trinity" });
  assert.deepEqual(await ranks(), [["Trinity", "Gold 2"], ["Neo", "Gold 2"]], "the list has no use for the other parts");
});

test("a look at an older season is not a search", async () => {
  await lookUp({ seasonId: "division.bro.official.pc-2018-40" });
  assert.deepEqual(await listed(), []);
});
