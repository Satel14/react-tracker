const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { createFakePubg } = require("../../test/fixtures/fakePubg.cjs");
const { createParsePlayerRank } = require("./parsePlayerRank");
const { createNoopRankPointHistoryService } = require("../rankPointHistory");
const { createLocatePlayer } = require("./locatePlayer");
const { failureCode } = require("../failure");

const pubg = createFakePubg();
const service = createParsePlayerRank({ pubgApiKey: "k", rankPointHistory: createNoopRankPointHistoryService() });
const { parsePlayerRank, resolvePlayerBatch } = service;

beforeEach(() => pubg.newDay());
after(() => pubg.restore());

const NOBODY = `account.${"f".repeat(32)}`;
const isNotFound = (error) => failureCode(error) === "not_found";

test("an account id that belongs to nobody costs one question", async () => {
  await assert.rejects(parsePlayerRank("steam", NOBODY, {}), isNotFound);
  assert.deepEqual(pubg.asked.filter((kind) => kind !== "seasons"), ["profile"]);
});

test("a player who was not there is not asked about again for five minutes", async () => {
  for (const text of [NOBODY, "NoSuchPlayer"]) {
    pubg.newDay();
    await assert.rejects(parsePlayerRank("steam", text, {}), isNotFound);
    const asked = pubg.asked.length;
    pubg.minutes(4);
    await assert.rejects(parsePlayerRank("steam", text, { seasonId: pubg.SEASON }), isNotFound);
    assert.equal(pubg.asked.length, asked, text);
    pubg.minutes(2);
    await assert.rejects(parsePlayerRank("steam", text, {}), isNotFound);
    assert.equal(pubg.asked.length, asked + 1, text);
  }
});

test("only a real no is remembered, and only for that platform", async () => {
  pubg.newPlayer();
  const { name } = pubg.player;
  pubg.faults.search = 503;
  await assert.rejects(parsePlayerRank("steam", name, {}));
  pubg.faults = {};
  assert.equal((await parsePlayerRank("steam", name, {})).data.platformInfo.platformUserHandle, name);

  await assert.rejects(parsePlayerRank("steam", "OnXboxOnly", {}), isNotFound);
  pubg.player.name = "OnXboxOnly";
  assert.ok((await parsePlayerRank("xbox", "OnXboxOnly", {})).data);
});

// The page asks the other platforms, and other spellings, right after a "not
// found". A name that has since been taken must be found.
test("the search on other platforms asks PUBG itself, and a hit ends the memory", async () => {
  pubg.newPlayer();
  const { name } = pubg.player;
  pubg.player.name = "SomebodyElse";
  await assert.rejects(parsePlayerRank("psn", name, {}), isNotFound);
  pubg.player.name = name;

  const locate = createLocatePlayer({ resolvePlayerBatch, getProfile: () => null, isRateLimited: () => false });
  const { found, complete } = await locate("steam", name);
  assert.ok(found.some((hit) => hit.platform === "psn"), JSON.stringify(found));
  assert.equal(complete, true);
  assert.ok((await parsePlayerRank("psn", name, {})).data, "five minutes are not over, but he has been found");
});

test("a failed record request is not repeated within the same lookup", async () => {
  pubg.newPlayer();
  pubg.faults.profile = 503;
  const { data } = await parsePlayerRank("steam", pubg.player.id, {});
  assert.equal(pubg.count("profile"), 1);
  assert.deepEqual(data.unanswered, ["matches"]);
});

test("a no about a player who was here an hour ago is passed on, but not remembered", async () => {
  pubg.newPlayer();
  const { name } = pubg.player;
  await parsePlayerRank("steam", name, {});
  pubg.minutes(60);
  pubg.faults.lifetime = 404;
  await assert.rejects(parsePlayerRank("steam", name, {}), isNotFound);
  pubg.faults = {};
  assert.ok((await parsePlayerRank("steam", name, {})).data.season);
});
