const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { createFakePubg } = require("../../test/fixtures/fakePubg.cjs");
const { createParsePlayerRank } = require("./parsePlayerRank");
const { createNoopRankPointHistoryService } = require("../rankPointHistory");
const { withClient, spendCall, CALLS_PER_CLIENT } = require("./clientBudget");
const { failureCode } = require("../failure");

const pubg = createFakePubg();
const { parsePlayerRank, getPlayerExtras, resolvePlayerBatch } = createParsePlayerRank({
  pubgApiKey: "k",
  rankPointHistory: createNoopRankPointHistoryService(),
});

beforeEach(() => pubg.newDay());
after(() => pubg.restore());

const open = () => parsePlayerRank("steam", pubg.player.name, {});
const MASTERY = ["survival", "weapon"];

// The page always looks the player up first, so nobody else needs an answer,
// and one costs about seven requests.
test("the extras of a player nobody has opened are not fetched", async () => {
  pubg.newPlayer();
  const { name, id } = pubg.player;
  for (const text of [name, id]) {
    await assert.rejects(getPlayerExtras("steam", text), (error) => failureCode(error) === "not_found", text);
  }
  assert.deepEqual(pubg.asked, []);

  await resolvePlayerBatch("steam", [name]);
  pubg.asked = [];
  await assert.rejects(getPlayerExtras("steam", name), (error) => failureCode(error) === "not_found");
  assert.deepEqual(pubg.asked, [], "knowing the name is not having opened the profile");

  await open();
  for (const text of [name, id]) assert.equal((await getPlayerExtras("steam", text)).status, "ok");
  await assert.rejects(getPlayerExtras("xbox", id), (error) => failureCode(error) === "not_found", "on that platform");
});

test("complete extras are kept for half an hour, incomplete ones for two minutes", async () => {
  pubg.newPlayer();
  await open();
  await getPlayerExtras("steam", pubg.player.name);
  pubg.minutes(29);
  await getPlayerExtras("steam", pubg.player.name);
  assert.equal(pubg.count(...MASTERY), 2);
  pubg.minutes(2);
  await getPlayerExtras("steam", pubg.player.name);
  assert.equal(pubg.count(...MASTERY), 4);

  pubg.newDay();
  pubg.newPlayer();
  await open();
  pubg.faults.weapon = 503;
  assert.equal((await getPlayerExtras("steam", pubg.player.name)).weaponMastery, null);
  pubg.faults = {};
  pubg.minutes(1);
  assert.equal((await getPlayerExtras("steam", pubg.player.name)).status, "partial");
  assert.equal(pubg.count("weapon"), 1);
  pubg.minutes(1);
  const healed = await getPlayerExtras("steam", pubg.player.name);
  assert.equal(healed.status, "ok");
  assert.deepEqual(healed.weaponMastery, []);
});

// Who plays with whom, and on which servers, is read from those files.
test("extras made without match files PUBG did not send are incomplete too", async () => {
  pubg.newPlayer(4);
  pubg.faults.match = 503;
  await open();
  const extras = await getPlayerExtras("steam", pubg.player.name);
  assert.equal(extras.party, null);
  assert.equal(extras.status, "partial");
  assert.match(extras.error, /matches: 4/);

  pubg.faults = {};
  pubg.minutes(2);
  const healed = await getPlayerExtras("steam", pubg.player.name);
  assert.deepEqual(healed.party, []);
  assert.equal(healed.status, "ok");
});

test("a match PUBG no longer has does not make the extras incomplete", async () => {
  const { matches } = pubg.newPlayer(4);
  pubg.faults.match = (url) => (url.endsWith(matches[1].id) ? 404 : null);
  await open();
  assert.equal((await getPlayerExtras("steam", pubg.player.name)).status, "ok");
});

test("extras cut short by one visitor's own limit are not kept for everybody", async () => {
  pubg.newPlayer();
  await open();
  const cut = await withClient("visitor-a", async () => {
    for (let i = 0; i < CALLS_PER_CLIENT; i += 1) spendCall();
    return getPlayerExtras("steam", pubg.player.name);
  });
  assert.equal(cut.status, "partial");
  assert.ok(!("ownShare" in cut), "that is not the page's business");
  assert.equal((await withClient("visitor-b", () => getPlayerExtras("steam", pubg.player.name))).status, "ok");
});
