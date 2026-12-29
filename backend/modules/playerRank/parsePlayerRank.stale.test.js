const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { createFakePubg } = require("../../test/fixtures/fakePubg.cjs");
const { createParsePlayerRank } = require("./parsePlayerRank");
const { createNoopRankPointHistoryService } = require("../rankPointHistory");
const { setRateLimited, getStalePlayerData } = require("./state");
const { failureCode } = require("../failure");

const pubg = createFakePubg();
const { SEASON, LAST_SEASON } = pubg;
const { parsePlayerRank } = createParsePlayerRank({ pubgApiKey: "k", rankPointHistory: createNoopRankPointHistoryService() });

beforeEach(() => pubg.newDay());
after(() => pubg.restore());

const look = async (text = pubg.player.name, seasonId = null) => (await parsePlayerRank("steam", text, { seasonId })).data;

test("while PUBG is down the last copy is served, marked and dated", async () => {
  for (const fault of [500, 502, 503, "silence", 429]) {
    pubg.newDay();
    pubg.newPlayer();
    const { asOf } = await look();
    pubg.minutes(40);
    pubg.faults.all = fault;
    const copy = await look();
    assert.equal(copy.season.rankedInfo.label, "Crystal 1", String(fault));
    assert.equal(copy.stale, true, String(fault));
    assert.equal(copy.asOf, asOf);
    assert.ok(copy.nextUpdateAt >= pubg.now);
  }
});

// Every request waits ten seconds for an answer before it gives up.
test("when PUBG is silent a visitor waits for it once, not twice, before the copy", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(40);
  const asked = pubg.asked.length;
  pubg.faults.all = "silence";
  assert.equal((await look()).stale, true);
  assert.deepEqual(pubg.asked.slice(asked).sort(), ["lifetime", "ranked", "season"], "and not for the player's record after that");

  pubg.minutes(3);
  pubg.faults.all = 503;
  await look();
  assert.ok(pubg.count("profile") > 0, "a refusal is quick, so everything is asked");
});

test("a player opened by name is known by id as well", async () => {
  const { id } = pubg.newPlayer();
  await look();
  assert.equal(getStalePlayerData(`steam:${id}:current`)?.data.platformInfo.platformUserHandle, pubg.player.name);
});

test("an older copy of the totals does not take the place of newer ones", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(5 * 60);
  const now = pubg.now;
  let calls = 0;
  let firstIsDone = false;
  pubg.faults.lifetime = async () => {
    calls += 1;
    if (calls === 1) return undefined;
    await pubg.until(() => firstIsDone);
    return 503;
  };
  await Promise.all([look().finally(() => { firstIsDone = true; }), look(pubg.player.name, LAST_SEASON)]);
  assert.equal(calls, 2, "sanity: two lookups, one of them refused");

  pubg.minutes(31);
  pubg.faults = { all: 503 };
  assert.equal((await look()).asOf, now);
});

test("an outage is not met with a new round of requests on every view", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(40);
  pubg.faults.all = 503;
  await look();
  const asked = pubg.asked.length;
  pubg.minutes(1);
  await look();
  assert.equal(pubg.asked.length, asked);
  pubg.minutes(1);
  pubg.faults = {};
  assert.ok(!("stale" in (await look())), "and it ends as soon as PUBG is back");
});

test("a player PUBG does not know, and a key it does not accept, are not covered up", async () => {
  for (const status of [404, 401]) {
    pubg.newDay();
    pubg.newPlayer();
    await look();
    pubg.minutes(40);
    pubg.faults.all = status;
    await assert.rejects(look(), (error) => error.status === status, String(status));
  }
});

test("a copy is given up after six hours, and the visitor learns what is wrong", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(6 * 60 + 1);
  pubg.faults.all = "silence";
  await assert.rejects(look(), (error) => failureCode(error) === "unavailable" && error instanceof Error);
  pubg.newDay();
  pubg.newPlayer();
  pubg.faults.all = 503;
  await assert.rejects(look(), (error) => error.status === 503);
});

// Update sends the season id, a pasted link an account id. All of them mean
// the profile that is already in memory.
test("during the pause a known player is answered however he is asked for", async () => {
  pubg.newPlayer();
  const { asOf } = await look();
  const { name, id } = pubg.player;

  pubg.minutes(10);
  setRateLimited();
  pubg.asked = [];
  for (const [text, seasonId] of [[name], [name, SEASON], [id], [id, SEASON]]) {
    const data = await look(text, seasonId);
    assert.equal(data.asOf, asOf, `${text} ${seasonId}`);
    assert.ok(!("stale" in data), "nothing newer would have been fetched anyway");
  }

  pubg.minutes(30);
  setRateLimited();
  for (const [text, seasonId] of [[name], [name, SEASON], [id], [id, SEASON]]) {
    const data = await look(text, seasonId);
    assert.equal(data.stale, true, `${text} ${seasonId}`);
    assert.equal(data.nextUpdateAt, pubg.now + 20 * 1000, "when the pause ends");
  }
  assert.deepEqual(pubg.asked, []);
});

test("during the pause an old copy is found by an id or a season nobody has asked with before", async () => {
  for (const wayToAsk of [({ id }) => [id], ({ name }) => [name, SEASON], ({ id }) => [id, SEASON]]) {
    pubg.newDay();
    pubg.newPlayer();
    await look();
    pubg.minutes(40);
    setRateLimited();
    const data = await look(...wayToAsk(pubg.player));
    assert.equal(data.season.rankedInfo.label, "Crystal 1", String(wayToAsk));
    assert.equal(data.stale, true);
  }
});

// A favourite opens the player by id, a search by name.
test("a player opened by id is known by name too, also while PUBG cannot look names up", async () => {
  pubg.newPlayer();
  const { asOf } = await look(pubg.player.id);
  pubg.minutes(5);
  pubg.faults.search = 503;
  for (const seasonId of [null, SEASON]) {
    assert.equal((await look(pubg.player.name, seasonId)).asOf, asOf, String(seasonId));
  }
  assert.equal(pubg.count("search"), 0, "his record has said the name already");
});

test("the mark belongs to the answer, not to the copy in memory", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(31);
  setRateLimited();
  assert.equal((await look()).stale, true);
  pubg.minutes(1);
  assert.ok(!("stale" in (await look())));
});

test("one season is never shown in place of another", async () => {
  pubg.newPlayer();
  await look();
  setRateLimited();
  await assert.rejects(look(pubg.player.name, LAST_SEASON), (error) => error.status === 429);
});

test("a copy is found by the name the player was asked for, even when that name has to be looked up again", async () => {
  pubg.newPlayer();
  await look();
  const text = pubg.player.name;
  for (let i = 0; i < 11; i += 1) {
    pubg.minutes(31);
    await look();
  }
  assert.equal(pubg.count("search"), 1);
  pubg.minutes(31);
  pubg.faults.all = 503;
  assert.equal((await look(text)).stale, true);
  assert.ok(getStalePlayerData(`steam:${text}:current`)?.data.platformInfo, "the share card asks this way");
  assert.equal(getStalePlayerData("steam:Nobody:current"), null);
});

test("a copy still within its half hour is not called old because only the name could not be checked", async () => {
  pubg.newPlayer();
  await look();
  for (let i = 0; i < 11; i += 1) {
    pubg.minutes(31);
    await look();
  }
  const { asOf } = await look();
  pubg.minutes(22);
  pubg.faults.search = 503;
  const data = await look();
  assert.equal(pubg.count("search"), 2, "sanity: after six hours the name is asked for again");
  assert.equal(data.asOf, asOf);
  assert.ok(!("stale" in data));
});

test("a failure that is news leaves its stack in the log although the page got a copy", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(31);
  pubg.logged = [];
  pubg.faults.lifetime = { body: {} };
  assert.equal((await look()).stale, true);
  const stacks = pubg.logged.filter((line) => /No stats found[^\n]*\n\s+at /.test(line));
  assert.equal(stacks.length, 1, pubg.logged.join("\n"));
});
