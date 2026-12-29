const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createRankPointHistoryService, createNoopRankPointHistoryService, READ_TIMEOUT_MS } = require("./index");
const { __resetRankPointStore } = require("./pgStore");
const { applyReading } = require("./reading");
const { attributeRankPoints } = require("./attribute");
const { __setPool } = require("../db/pool");
const { getRuntimeStats, __resetRuntimeStats } = require("../runtimeStats");

// The write is fire-and-forget, so the counter moves a tick after annotate
// resolves rather than inside it.
const settle = () => new Promise((resolve) => setImmediate(resolve));

const H = 60 * 60 * 1000;
const T0 = Date.parse("2026-08-26T18:00:00Z");
const NOW = T0 + 3 * H;
const KEY = { shard: "steam", accountId: "account." + "b".repeat(32), seasonId: "division.bro.official.pc-2018-42" };
const RANKED = { "squad-fpp": { currentRankPoint: 3023, roundsPlayed: 101, currentTier: { tier: "Gold", subTier: "1" } } };
const RANKED_INFO = { tier: "Gold", subTier: "1" };
const BASELINE = { id: 1, rankPoint: 3000, roundsPlayed: 100, tier: "Gold", modes: {}, firstSeenAt: T0, lastSeenAt: T0 };
const MATCHES = {
  summary: { total: 1 },
  items: [{ id: "m", createdAt: new Date(T0 + H).toISOString(), matchType: "competitive" }],
};

function fakeStore({ configured = true, series = [BASELINE], loadError = null, recordError = null, refusal = null, hang = false } = {}) {
  const calls = { load: [], record: [] };
  return {
    calls,
    isConfigured: () => configured,
    loadSeries: async (key) => {
      calls.load.push(key);
      if (hang) return new Promise(() => {});
      if (loadError) throw loadError;
      return series;
    },
    recordReading: async (key, reading, options) => {
      calls.record.push({ key, reading, options });
      if (recordError) throw recordError;
      if (refusal) return { changed: false, error: refusal };
      return { changed: true };
    },
  };
}

const annotateWith = (store, overrides = {}) =>
  createRankPointHistoryService({ store, now: () => NOW, ...overrides }).annotate({
    ...KEY, rankedGameModeStats: RANKED, rankedInfo: RANKED_INFO, matches: MATCHES,
  });

test("exposes the spec's read timeout", () => {
  assert.equal(READ_TIMEOUT_MS, 3000);
});

test("passes matches through untouched when the store is not configured", async () => {
  const store = fakeStore({ configured: false });
  const result = await annotateWith(store);
  assert.equal(result, MATCHES);
  assert.equal(store.calls.load.length, 0);
});

test("passes matches through when there are no ranked modes", async () => {
  const store = fakeStore();
  const result = await createRankPointHistoryService({ store, now: () => NOW }).annotate({
    ...KEY, rankedGameModeStats: {}, rankedInfo: null, matches: MATCHES,
  });
  assert.equal(result, MATCHES);
  assert.equal(store.calls.load.length, 0);
});

// The write is fire-and-forget (queued as a microtask); let it start before asserting on it.
const flushWrites = () => new Promise((resolve) => setImmediate(resolve));

test("annotates from the stored series and records the new reading against the latest row", async () => {
  const store = fakeStore();
  const result = await annotateWith(store);
  await flushWrites();

  assert.deepEqual(result.items[0].rpDelta, { kind: "exact", value: 23 });
  assert.equal(result.summary.rankPoints, null);
  assert.deepEqual(store.calls.load, [KEY]);
  assert.equal(store.calls.record.length, 1);
  assert.deepEqual(store.calls.record[0].key, KEY);
  assert.deepEqual(store.calls.record[0].reading, {
    rankPoint: 3023, roundsPlayed: 101, tier: "Gold",
    modes: { "squad-fpp": { rankPoint: 3023, roundsPlayed: 101, tier: "Gold" } },
  });
  assert.deepEqual(store.calls.record[0].options, { latest: BASELINE, now: NOW });
});

test("a first-ever reading records with latest null and marks rows noBaseline", async () => {
  const store = fakeStore({ series: [] });
  const result = await annotateWith(store);
  await flushWrites();
  assert.deepEqual(result.items[0].rpDelta, { kind: "noBaseline" });
  assert.equal(store.calls.record[0].options.latest, null);
});

test("a failed read passes matches through and does not write", async () => {
  const store = fakeStore({ loadError: new Error("neon down") });
  const result = await annotateWith(store);
  assert.equal(result, MATCHES);
  assert.equal(store.calls.record.length, 0);
});

test("a read slower than the timeout passes matches through", async () => {
  const store = fakeStore({ hang: true });
  const started = Date.now();
  const result = await annotateWith(store, { readTimeoutMs: 20 });
  assert.equal(result, MATCHES);
  assert.ok(Date.now() - started < 1000);
  assert.equal(store.calls.record.length, 0);
});

test("a rejected write does not affect the annotated result", async () => {
  const store = fakeStore({ recordError: new Error("disk full") });
  const result = await annotateWith(store);
  await flushWrites();
  assert.deepEqual(result.items[0].rpDelta, { kind: "exact", value: 23 });
  assert.equal(store.calls.record.length, 1);
});

test("a throwing attribution degrades to the untouched matches object", async () => {
  const store = fakeStore();
  const hostile = { summary: { total: 1 }, get items() { throw new Error("boom"); } };
  const result = await createRankPointHistoryService({ store, now: () => NOW }).annotate({
    ...KEY, rankedGameModeStats: RANKED, rankedInfo: RANKED_INFO, matches: hostile,
  });
  assert.equal(result, hostile);
});

test("the noop service is a pass-through", async () => {
  const result = await createNoopRankPointHistoryService().annotate({ ...KEY, matches: MATCHES });
  assert.equal(result, MATCHES);
});

// Callers that would spend a PUBG request purely to feed this service need to
// ask first: annotate() is free to no-op, but the fetch behind it is not.
test("reports whether the store is configured", () => {
  assert.equal(createRankPointHistoryService({ store: fakeStore() }).isEnabled(), true);
  assert.equal(createRankPointHistoryService({ store: fakeStore({ configured: false }) }).isEnabled(), false);
  assert.equal(createNoopRankPointHistoryService().isEnabled(), false);
});

// Every RP delta on the Recent Matches card is diffed against these readings,
// and they are written fire-and-forget: nothing in the response fails when the
// write does. A process that has served lookups with this stuck at zero is the
// only outward sign that the series feeding those deltas has stopped growing.
test("a stored reading is counted where /healthz can see it", async () => {
  __resetRuntimeStats();
  const store = fakeStore();

  await annotateWith(store);
  await settle();

  const { rankPointReadings } = getRuntimeStats();
  assert.equal(rankPointReadings.count, 1);
  assert.ok(Date.parse(rankPointReadings.lastAt));
});

// A rejected write is exactly the case this count exists to expose. Counting
// the attempt rather than the outcome would report a healthy series while
// Postgres refused every row -- the silent-failure shape /healthz is for.
test("a write that is rejected is not counted as a reading", async () => {
  __resetRuntimeStats();
  // The way the real store reports it: it catches the error and says so.
  const store = fakeStore({ refusal: "data transfer quota exceeded" });

  await annotateWith(store);
  await settle();

  assert.equal(getRuntimeStats().rankPointReadings.count, 0);
});

// The table behind the real store, as far as its five statements go.
function fakeTable() {
  const table = { rows: [], statements: [], refuse: null };
  let nextId = 1;
  table.query = async (text, params) => {
    const verb = text.trim().split(/\s+/)[0];
    table.statements.push(verb);
    if (table.refuse === verb) throw new Error("refused");
    const mine = (row) => row.shard === params[0] && row.account_id === params[1] && row.season_id === params[2];
    if (verb === "SELECT") {
      return { rows: table.rows.filter(mine).sort((a, b) => b.first_seen_at - a.first_seen_at).slice(0, params[3]) };
    }
    if (verb === "INSERT") {
      const [shard, account_id, season_id, rank_point, rounds_played, tier, modes, seen] = params;
      const row = { id: String(nextId++), shard, account_id, season_id, rank_point, rounds_played, tier, modes, first_seen_at: seen, last_seen_at: seen };
      table.rows.push(row);
      return { rows: /RETURNING id/.test(text) ? [{ id: row.id }] : [] };
    }
    if (verb === "UPDATE") {
      const row = table.rows.find((candidate) => String(candidate.id) === String(params[0]));
      if (row) row.last_seen_at = Math.max(row.last_seen_at, params[1]);
    }
    return { rows: [] };
  };
  table.count = (verb) => table.statements.filter((seen) => seen === verb).length;
  return table;
}

const onTable = (t, table) => {
  __setPool(table);
  __resetRankPointStore();
  t.after(() => { __setPool(null); __resetRankPointStore(); });
};

const MINUTE = 60 * 1000;
const readingAt = (rankPoint, roundsPlayed) => ({
  "squad-fpp": { currentRankPoint: rankPoint, roundsPlayed, currentTier: { tier: "Gold", subTier: "1" } },
});

// One page left open on a ranked player for an hour, two matches in it.
async function hourOfReadings(ask, clock) {
  const answers = [];
  for (let minute = 0; minute < 60; minute += 1) {
    clock.now = T0 + minute * MINUTE;
    const stats = readingAt(3000 + (minute > 20 ? 25 : 0) - (minute > 45 ? 18 : 0), 50 + (minute > 20) + (minute > 45));
    answers.push(await ask({
      rankedGameModeStats: stats,
      matches: {
        summary: {},
        complete: true,
        fetchedAt: clock.now,
        items: [[2, 1], [27, 2]]
          .filter(([start]) => minute > start + 18)
          .map(([start, id]) => ({ id, matchType: "competitive", createdAt: new Date(T0 + start * MINUTE).toISOString(), duration: 1080, survivalTime: 1000 })),
      },
    }));
    await settle();
  }
  return answers;
}

// Postgres bills by the hour it is awake, and it falls asleep after five quiet
// minutes: an overlay that stayed open kept it up day and night.
test("an hour on one player's page asks Postgres only when something changed", async (t) => {
  const table = fakeTable();
  onTable(t, table);
  const clock = { now: T0 };
  const service = createRankPointHistoryService({ now: () => clock.now });
  const answers = await hourOfReadings((asked) => service.annotate({ ...KEY, rankedInfo: RANKED_INFO, ...asked }), clock);

  let series = [];
  const everyReading = await hourOfReadings(({ rankedGameModeStats: { "squad-fpp": { currentRankPoint, roundsPlayed } }, matches }) => {
    series = applyReading(series, { rankPoint: currentRankPoint, roundsPlayed, tier: "Gold" }, clock.now);
    return attributeRankPoints({ series, matches });
  }, clock);

  assert.deepEqual(answers, everyReading, "the answers are those of a series that saw every minute");
  assert.equal(table.count("SELECT"), 1);
  assert.equal(table.count("INSERT"), 3);
  assert.equal(table.count("UPDATE"), 2, "each of the two older rows once, when the next one came");
  assert.deepEqual(table.rows.map((row) => row.last_seen_at), [T0 + 20 * MINUTE, T0 + 45 * MINUTE, T0 + 46 * MINUTE]);

  await service.flush();
  assert.equal(table.rows.at(-1).last_seen_at, T0 + 59 * MINUTE, "the last sighting is written before the process goes");
  await service.flush();
  assert.equal(table.count("UPDATE"), 3);
});

test("a repeated reading counts as one, though nothing is written", async (t) => {
  __resetRuntimeStats();
  const table = fakeTable();
  onTable(t, table);
  const service = createRankPointHistoryService({ now: () => NOW });
  for (let i = 0; i < 3; i += 1) {
    await service.annotate({ ...KEY, rankedGameModeStats: RANKED, rankedInfo: RANKED_INFO, matches: MATCHES });
    await settle();
  }
  assert.equal(getRuntimeStats().rankPointReadings.count, 3);
  assert.equal(table.count("INSERT"), 1);
});

test("a write Postgres refused is forgotten, not remembered as if it were stored", async (t) => {
  const table = fakeTable();
  onTable(t, table);
  const clock = { now: T0 };
  const service = createRankPointHistoryService({ now: () => clock.now });
  const read = async (rankPoint, roundsPlayed) => {
    clock.now += MINUTE;
    const result = await service.annotate({ ...KEY, rankedGameModeStats: readingAt(rankPoint, roundsPlayed), rankedInfo: RANKED_INFO, matches: MATCHES });
    await settle();
    return result;
  };

  await read(3000, 50);
  table.refuse = "INSERT";
  await read(3025, 51);
  table.refuse = null;
  await read(3025, 51);

  assert.deepEqual(table.rows.map((row) => row.rank_point), [3000, 3025]);
  assert.equal(table.rows[0].last_seen_at, T0 + MINUTE, "the older row was not touched in the new one's place");
  assert.equal(table.count("SELECT"), 2, "read again after the refusal");
});

test("readings that arrive together are written in order, each against the one before", async (t) => {
  const table = fakeTable();
  onTable(t, table);
  const service = createRankPointHistoryService({ now: () => NOW });
  const read = (rankPoint, roundsPlayed) =>
    service.annotate({ ...KEY, rankedGameModeStats: readingAt(rankPoint, roundsPlayed), rankedInfo: RANKED_INFO, matches: MATCHES });

  await Promise.all([read(3000, 50), read(3025, 51), read(3025, 51)]);
  await settle();
  assert.equal(table.count("SELECT"), 1);
  assert.deepEqual(table.rows.map((row) => row.rounds_played), [50, 51]);
  assert.equal(table.count("UPDATE"), 0);
});

test("a failed read is tried again with the next reading, not remembered", async () => {
  const store = fakeStore({ loadError: new Error("neon waking up") });
  const service = createRankPointHistoryService({ store, now: () => NOW });
  const ask = () => service.annotate({ ...KEY, rankedGameModeStats: RANKED, rankedInfo: RANKED_INFO, matches: MATCHES });

  assert.equal(await ask(), MATCHES);
  store.loadSeries = async (key) => { store.calls.load.push(key); return [BASELINE]; };
  assert.deepEqual((await ask()).items[0].rpDelta, { kind: "exact", value: 23 });
  assert.equal(store.calls.load.length, 2);
});

test("a series that arrives after the wait is used for the next reading", async () => {
  let release;
  const store = fakeStore();
  store.loadSeries = async (key) => {
    store.calls.load.push(key);
    await new Promise((resolve) => { release = resolve; });
    return [BASELINE];
  };
  const service = createRankPointHistoryService({ store, now: () => NOW, readTimeoutMs: 10 });
  const ask = () => service.annotate({ ...KEY, rankedGameModeStats: RANKED, rankedInfo: RANKED_INFO, matches: MATCHES });

  assert.equal(await ask(), MATCHES);
  release();
  await settle();
  assert.deepEqual((await ask()).items[0].rpDelta, { kind: "exact", value: 23 });
  assert.equal(store.calls.load.length, 1);
});

test("players and seasons are kept apart, and only so many of them", async (t) => {
  const table = fakeTable();
  onTable(t, table);
  const service = createRankPointHistoryService({ now: () => NOW, seriesInMemory: 2 });
  const read = (change) =>
    service.annotate({ ...KEY, ...change, rankedGameModeStats: RANKED, rankedInfo: RANKED_INFO, matches: MATCHES });
  for (const change of [{ shard: "steam" }, { shard: "kakao" }, { shard: "kakao" }, { seasonId: "s43" }, { shard: "steam" }]) {
    await read(change);
    await settle();
  }
  assert.equal(table.count("SELECT"), 4, "the second kakao reading came from memory, the first player had been dropped");
  assert.equal(table.rows.length, 3);
});
