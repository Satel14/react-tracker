const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { createFakePubg } = require("../../test/fixtures/fakePubg.cjs");
const { createParsePlayerRank } = require("./parsePlayerRank");
const { statsCache } = require("./state");
const { getRuntimeStats, __resetRuntimeStats } = require("../runtimeStats");

const pubg = createFakePubg();
const { SEASON, MIN, rankedMode } = pubg;

let readings;
let annotates;
const history = {
  isEnabled: () => true,
  annotate: async (args) => {
    readings.push({ stats: args.rankedGameModeStats, tier: args.rankedInfo?.tier, matches: args.matches });
    return annotates ? { ...args.matches, summary: { ...args.matches.summary, rankPoints: { reading: readings.length } } } : args.matches;
  },
};
const { parsePlayerRank, getPlayerExtras } = createParsePlayerRank({ pubgApiKey: "k", rankPointHistory: history });

beforeEach(() => {
  pubg.newDay();
  readings = [];
  annotates = true;
});
after(() => pubg.restore());

const look = async (text = pubg.player.name, seasonId = null) => (await parsePlayerRank("steam", text, { seasonId })).data;
const promote = () => {
  pubg.ranked = { "squad-fpp": rankedMode({ currentTier: { tier: "Diamond", subTier: "4" }, currentRankPoint: 3021, roundsPlayed: 101, kills: 157 }) };
};
const entryOf = () => statsCache.get(`steam:${pubg.player.id}:${SEASON}`);

test("the rank read for the history is the rank the page shows", async () => {
  for (const withHistory of [true, false]) {
    pubg.newDay();
    pubg.newPlayer();
    annotates = withHistory;
    readings = [];
    const before = await look();
    assert.equal(before.season.rankedInfo.label, "Crystal 1");

    promote();
    pubg.minutes(5);
    pubg.asked = [];
    const after = await look();
    assert.deepEqual(pubg.asked, ["ranked"], "one request, the same as before");
    assert.equal(after.season.rankedInfo.label, "Diamond 4");
    assert.equal(after.season.rankedInfo.currentRankPoint, 3021);
    assert.equal(after.season.breakdown.ranked.matchesPlayed.value, 101);
    assert.equal(after.season.stats.kills.value, 40 + 157, "the totals follow");
    assert.equal(after.season.breakdown.normal.kills.value, 40);
    assert.equal(readings.at(-1).tier, "diamond", "and the stored reading gets the tier of its own time");
  }
});

test("a refreshed rank does not renew the half hour the rest of the answer has", async () => {
  pubg.newPlayer();
  const { asOf, nextUpdateAt } = await look();
  for (let minute = 5; minute <= 29; minute += 6) {
    pubg.now = asOf + minute * MIN;
    const data = await look();
    assert.equal(data.nextUpdateAt, nextUpdateAt);
    assert.equal(data.asOf, asOf);
  }
  assert.equal(pubg.count("lifetime"), 1);
  pubg.now = asOf + 30 * MIN;
  await look();
  assert.equal(pubg.count("lifetime"), 2);
});

test("a ranked answer without a rank in it does not take the rank away", async () => {
  pubg.newPlayer();
  await look();
  for (const ranked of [{}, { squad: {} }]) {
    pubg.ranked = ranked;
    pubg.minutes(2);
    assert.equal((await look()).season.rankedInfo.label, "Crystal 1");
  }
  assert.equal(readings.length, 1, "nor is it stored as a reading");
});

test("an old rank carried over an outage is not stored as a new reading", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(31);
  pubg.faults.ranked = 503;
  await look();
  assert.equal(readings.length, 1);

  pubg.now += 10 * 1000;
  await look();
  assert.equal(pubg.count("ranked"), 2, "the next view does not ask again at once");
  pubg.faults = {};
  promote();
  pubg.minutes(1);
  const healed = await look();
  assert.equal(healed.season.rankedInfo.label, "Diamond 4");
  assert.ok(!("stale" in healed), "nothing old is left in it");
});

test("a reading is taken even when the match list did not come", async () => {
  pubg.newPlayer();
  pubg.faults.profile = 503;
  const data = await look(pubg.player.id);
  assert.deepEqual(data.unanswered, ["matches"]);
  assert.equal(readings.length, 1);
});

// The warm view asks for one thing, a full lookup for many, and still the slow
// one can finish last.
test("a slow view does not put older numbers over newer ones", async () => {
  pubg.newPlayer();
  await look();

  pubg.minutes(29);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const then = { body: { data: { attributes: { rankedGameModeStats: pubg.ranked } } } };
  let first = true;
  pubg.faults.ranked = async () => {
    if (!first) return null;
    first = false;
    await gate;
    return then;
  };
  const slow = look();
  await pubg.until(() => pubg.count("ranked") >= 2);

  pubg.minutes(2);
  promote();
  pubg.playMatch();
  const fresh = await look(pubg.player.name, SEASON);
  assert.equal(fresh.matches.items.length, 3);

  release();
  const late = await slow;
  assert.equal(entryOf().data.data.matches.items.length, 3);
  assert.equal(entryOf().timestamp, pubg.now);
  assert.equal(entryOf().data.data.season.rankedInfo.label, "Diamond 4");
  assert.equal(late.matches.items.length, 3, "and the slow view gets the newer answer too");
  assert.equal(late.season.rankedInfo.label, "Diamond 4");
});

test("a rank that arrives late does not undo the matches that came meanwhile", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(31);
  pubg.playMatch();
  pubg.faults.profile = 503;
  assert.equal((await look()).matches.items.length, 2, "sanity: the list is the old one");

  pubg.minutes(1);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  pubg.faults = { ranked: async () => { await gate; return null; } };
  const asked = pubg.count("ranked");
  const slow = look();
  await pubg.until(() => pubg.count("ranked") > asked);

  await getPlayerExtras("steam", pubg.player.name);
  assert.equal((await look(pubg.player.name, SEASON)).matches.items.length, 3);
  promote();
  release();
  const late = await slow;
  assert.equal(late.matches.items.length, 3);
  assert.equal(late.season.rankedInfo.label, "Diamond 4");
  assert.equal(entryOf().data.data.matches.items.length, 3);
});

test("one player asked for by name, by id and by season at once is fetched once", async () => {
  pubg.newPlayer();
  const { name, id } = pubg.player;
  await look();
  pubg.minutes(31);
  pubg.asked = [];
  __resetRuntimeStats();
  const answers = await Promise.all([look(name), look(id), look(name, SEASON), look(id, SEASON)]);
  assert.equal(pubg.count("lifetime"), 1);
  assert.equal(pubg.count("season", "ranked"), 2);
  assert.equal(pubg.count("profile"), 1);
  answers.forEach((data) => assert.equal(data.platformInfo.platformUserHandle, name));
  const { fresh, coalesced } = getRuntimeStats().rankLookups;
  assert.deepEqual([fresh, coalesced], [1, 3]);
});

test("a visitor who comes during the pause joins a lookup that is already on its way", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(31);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  pubg.faults.season = async () => { await gate; return null; };
  pubg.faults.ranked = 429;
  const first = look(pubg.player.name);
  await pubg.until(() => pubg.count("season") >= 2);
  await new Promise((resolve) => setImmediate(resolve));

  pubg.normal["squad-fpp"].kills = 77;
  const second = look(pubg.player.id);
  await new Promise((resolve) => setImmediate(resolve));
  release();
  for (const data of await Promise.all([first, second])) {
    assert.equal(data.season.breakdown.normal.kills.value, 77);
  }
});
