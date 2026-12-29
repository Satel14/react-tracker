const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { createFakePubg } = require("../../test/fixtures/fakePubg.cjs");
const { createParsePlayerRank } = require("./parsePlayerRank");
const { createNoopRankPointHistoryService } = require("../rankPointHistory");
const { seasonCatalogCache } = require("./state");
const { getRuntimeStats, __resetRuntimeStats } = require("../runtimeStats");
const { withClient, CALLS_PER_CLIENT, spendCall } = require("./clientBudget");

const pubg = createFakePubg();
const { SEASON, LAST_SEASON, MIN } = pubg;
const { parsePlayerRank, getPlayerExtras } = createParsePlayerRank({
  pubgApiKey: "k",
  rankPointHistory: createNoopRankPointHistoryService(),
});

beforeEach(() => pubg.newDay());
after(() => pubg.restore());

const look = async (seasonId = null) => (await parsePlayerRank("steam", pubg.player.name, { seasonId })).data;
const rankOf = (data) => data.season?.rankedInfo?.label ?? null;

test("a complete answer says when PUBG gave it and when it will be asked again", async () => {
  pubg.newPlayer();
  const data = await look();
  assert.equal(data.asOf, pubg.now);
  assert.equal(data.nextUpdateAt, pubg.now + 30 * MIN);
  for (const key of ["stale", "unanswered"]) assert.ok(!(key in data), key);
  assert.ok(!("missing" in data.matches));

  const { asOf } = data;
  pubg.minutes(29);
  const later = await look();
  assert.equal(later.asOf, asOf, "a copy from memory keeps its own time");
  assert.equal(later.nextUpdateAt, asOf + 30 * MIN);
  assert.equal(pubg.count("lifetime"), 1);

  pubg.minutes(1);
  assert.equal((await look()).asOf, pubg.now, "half an hour is over");
  assert.equal(pubg.count("lifetime"), 2);
});

test("a rank PUBG did not send is unknown, not Unranked, and is asked for again two minutes later", async () => {
  pubg.newPlayer();
  pubg.faults.ranked = 503;
  const data = await look();
  assert.deepEqual(data.unanswered, ["ranked"]);
  assert.equal(data.season.rankedInfo, null);
  assert.equal(data.season.stats.kills.value, 40, "what PUBG did send is there");
  assert.equal(data.nextUpdateAt, pubg.now + 2 * MIN);

  pubg.faults = {};
  pubg.minutes(1);
  assert.deepEqual((await look()).unanswered, ["ranked"]);
  assert.equal(pubg.count("ranked"), 1, "not a request for every view");

  pubg.minutes(1);
  const healed = await look();
  assert.equal(rankOf(healed), "Crystal 1");
  assert.ok(!("unanswered" in healed));
  assert.equal(healed.nextUpdateAt, pubg.now + 30 * MIN);
});

test("every way of not answering counts, whichever half of the season it hits", async () => {
  for (const fault of [429, 500, 503, 401, "silence"]) {
    for (const [faults, expected] of [
      [{ season: fault }, ["season"]],
      [{ ranked: fault }, ["ranked"]],
      [{ season: fault, ranked: fault }, ["season", "ranked"]],
    ]) {
      pubg.newDay();
      pubg.newPlayer();
      pubg.faults = faults;
      const data = await look();
      assert.deepEqual(data.unanswered, expected, `${fault} ${Object.keys(faults)}`);
      assert.equal(data.selectedSeasonId, SEASON);
      assert.equal(data.seasons.length, 2, "the way back to another season is still there");
    }
  }
});

// Ranked did not exist in the first seasons. Asking every two minutes would
// never change that.
test("a refusal of the question itself is an answer and is kept like one", async () => {
  for (const status of [404, 400]) {
    pubg.newDay();
    pubg.newPlayer();
    pubg.faults.ranked = status;
    const data = await look(LAST_SEASON);
    assert.ok(!("unanswered" in data), String(status));
    assert.equal(data.nextUpdateAt, pubg.now + 30 * MIN);
    pubg.minutes(10);
    await look(LAST_SEASON);
    assert.equal(pubg.count("ranked"), 1);
  }
});

test("the part PUBG did not send comes from the last answer, and the page is told how old it is", async () => {
  pubg.newPlayer();
  const { asOf } = await look();

  pubg.minutes(31);
  pubg.normal["squad-fpp"].kills = 55;
  pubg.faults.ranked = 503;
  const mixed = await look();
  assert.equal(rankOf(mixed), "Crystal 1");
  assert.equal(mixed.season.breakdown.normal.kills.value, 55, "the part that was answered is the new one");
  assert.equal(mixed.stale, true);
  assert.equal(mixed.asOf, asOf);
  assert.ok(!("unanswered" in mixed));
  assert.equal(mixed.nextUpdateAt, pubg.now + 2 * MIN);

  pubg.faults = {};
  pubg.minutes(2);
  const healed = await look();
  assert.ok(!("stale" in healed));
  assert.equal(healed.asOf, pubg.now - 2 * MIN, "what did come two minutes ago is still good");
});

test("the normal half of the season is carried over the same way", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(31);
  pubg.faults.season = 503;
  const data = await look();
  assert.equal(data.season.breakdown.normal.kills.value, 40);
  assert.equal(data.stale, true);
  assert.ok(!("unanswered" in data));
});

test("the lifetime numbers are not asked for again with every season", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(5);
  await look(LAST_SEASON);
  assert.equal(pubg.count("season"), 2, "sanity: the other season was asked for");
  assert.equal(pubg.count("lifetime"), 1);
});

test("an incomplete answer does not cost the last complete one", async () => {
  pubg.newPlayer();
  await look();

  pubg.faults.ranked = 503;
  for (let i = 0; i < 3; i += 1) {
    pubg.minutes(31);
    assert.equal(rankOf(await look()), "Crystal 1", `outage, look ${i + 1}`);
  }
});

test("a part older than six hours is not passed off as current", async () => {
  pubg.newPlayer();
  await look();
  pubg.minutes(6 * 60 + 1);
  pubg.faults.ranked = 503;
  const data = await look();
  assert.equal(rankOf(data), null);
  assert.deepEqual(data.unanswered, ["ranked"]);
});

test("an older answer that there is no rank is not mistaken for a missing one", async () => {
  pubg.newPlayer();
  pubg.faults.ranked = 404;
  await look();
  pubg.minutes(31);
  pubg.faults.ranked = 503;
  const data = await look();
  assert.ok(!("unanswered" in data));
  assert.equal(data.stale, true);
});

test("when the player's record does not come, the last known matches stay", async () => {
  pubg.newPlayer();
  pubg.player.banType = "TemporaryBan";
  await look();
  pubg.minutes(31);
  pubg.faults.profile = 503;
  const data = await look();
  assert.equal(data.matches.items.length, 2);
  assert.equal(data.profile.banType, "TemporaryBan");
  assert.equal(data.stale, true);
  assert.ok(!("unanswered" in data));
});

test("a player whose record never came has unknown matches, and they appear once the record is there", async () => {
  pubg.newPlayer();
  pubg.faults.profile = 503;
  const byId = async () => (await parsePlayerRank("steam", pubg.player.id, {})).data;
  const data = await byId();
  assert.deepEqual(data.unanswered, ["matches"]);
  assert.deepEqual(data.matches.items, []);
  assert.match(data.profile.error, /profile/);
  assert.equal(data.nextUpdateAt, pubg.now + 2 * MIN);

  // The call for the extras, seconds later, brings the same record.
  pubg.faults = {};
  pubg.now += 5000;
  await getPlayerExtras("steam", pubg.player.id);
  pubg.asked = [];
  const healed = await byId();
  assert.equal(healed.matches.items.length, 2);
  assert.ok(!("unanswered" in healed));
  assert.equal(healed.platformInfo.platformUserHandle, pubg.player.name);
  assert.deepEqual(pubg.asked, [], "nothing was left to ask");
});

test("match files that do not load are counted, and the rest is tried again soon", async () => {
  const { matches } = pubg.newPlayer(8);
  const lost = new Set([matches[1].id, matches[4].id]);
  pubg.faults.match = (url) => (lost.has(url.split("/").at(-1)) ? 503 : null);
  const data = await look();
  assert.equal(data.matches.items.length, 6);
  assert.equal(data.matches.missing, 2);
  assert.ok(!("unanswered" in data));
  assert.equal(data.nextUpdateAt, pubg.now + 2 * MIN);

  lost.clear();
  pubg.minutes(2);
  const healed = await look();
  assert.equal(healed.matches.items.length, 8);
  assert.ok(!("missing" in healed.matches));
});

test("when no match file loads the list is unknown", async () => {
  pubg.newPlayer(3);
  pubg.faults.match = 503;
  const data = await look();
  assert.deepEqual(data.unanswered, ["matches"]);
  assert.equal(data.matches.missing, 3);
});

test("match files that failed are asked for again with the next lookup, not with every view", async () => {
  pubg.newPlayer(4);
  pubg.faults.match = 503;
  await look();
  const asked = pubg.count("match");
  for (let view = 0; view < 2; view += 1) {
    pubg.now += 50 * 1000;
    assert.deepEqual((await look()).unanswered, ["matches"]);
  }
  assert.equal(pubg.count("match"), asked);
});

test("without a season list the season is unknown, not empty", async () => {
  pubg.newPlayer();
  seasonCatalogCache.clear();
  pubg.faults.seasons = 503;
  const data = await look();
  assert.deepEqual(data.unanswered, ["season", "ranked"]);
  assert.equal(data.nextUpdateAt, pubg.now + 2 * MIN);

  pubg.faults = {};
  pubg.minutes(2);
  assert.equal(rankOf(await look()), "Crystal 1");
});

test("a season shown without the list of seasons is asked for again soon", async () => {
  pubg.newPlayer();
  seasonCatalogCache.clear();
  pubg.faults.seasons = 503;
  const data = await look(SEASON);
  assert.equal(rankOf(data), "Crystal 1");
  assert.deepEqual(data.seasons, []);
  assert.equal(data.nextUpdateAt, pubg.now + 2 * MIN);
});

// One visitor who has used up their share must not decide what the others see.
test("an answer cut short by one visitor's own limit is not kept for everybody", async () => {
  pubg.newPlayer();
  await look();
  const known = pubg.player;
  pubg.newDay();
  pubg.player = known;
  await parsePlayerRank("steam", known.name, {});
  pubg.minutes(31);

  const cut = await withClient("visitor-a", async () => {
    for (let i = 0; i < CALLS_PER_CLIENT - 1; i += 1) spendCall();
    return look();
  });
  assert.equal(cut.stale, true, "sanity: the limit was reached in the middle of the lookup");

  const other = await withClient("visitor-b", () => look());
  assert.ok(!("stale" in other));
  assert.equal(other.season.breakdown.ranked.matchesPlayed.value, 100);
});

test("who joins a lookup is not refused because the other's share ran out", async () => {
  pubg.newPlayer();
  const { name } = pubg.player;
  const spent = (key, text) => withClient(key, async () => {
    for (let i = 0; i < CALLS_PER_CLIENT; i += 1) spendCall();
    return parsePlayerRank("steam", text).catch((error) => error);
  });
  const fresh = (key, text) => withClient(key, () => parsePlayerRank("steam", text));

  const [first, sameName] = await Promise.all([spent("visitor-c", name), fresh("visitor-d", name)]);
  assert.equal(first.status, 429, "the one who used it up is");
  assert.equal(rankOf(sameName.data), "Crystal 1");


  // By name and by id, so that they meet later on the way.
  pubg.newDay();
  pubg.newPlayer();
  let joined = false;
  pubg.faults.season = () => pubg.until(() => joined);
  const nearlySpent = withClient("visitor-e", async () => {
    for (let i = 0; i < CALLS_PER_CLIENT - 3; i += 1) spendCall();
    return parsePlayerRank("steam", pubg.player.name);
  });
  await pubg.until(() => pubg.count("season") === 1);
  const alsoAsking = withClient("visitor-f", () => parsePlayerRank("steam", pubg.player.id));
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  joined = true;
  await nearlySpent;
  const byId = await alsoAsking;
  assert.equal(rankOf(byId.data), "Crystal 1", "a lookup cut short is made again for the one who joined it");
});

test("answers with something missing are counted where the owner can see them", async () => {
  __resetRuntimeStats();
  pubg.newPlayer();
  await look();
  assert.deepEqual(getRuntimeStats().incompleteLookups, { count: 0, lastAt: null });
  pubg.minutes(31);
  pubg.faults.ranked = 503;
  await look();
  assert.equal(getRuntimeStats().incompleteLookups.count, 1);
});
