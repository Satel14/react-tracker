const test = require("node:test");
const assert = require("node:assert");
const { createLeaderboardService } = require("../modules/leaderboard/leaderboardService");

const rawPayload = {
  included: [
    { type: "player", id: "account.a", attributes: { name: "Alpha", rank: 1, stats: { rankPoints: 6000 } } },
  ],
};

function makeService(overrides = {}) {
  const calls = { urls: [] };
  const doRequest = overrides.doRequest || (async (url) => { calls.urls.push(url); return rawPayload; });
  const getSeasonCatalog = overrides.getSeasonCatalog || (async () => ({ seasons: [{ id: "s-current" }], currentSeasonId: "s-current" }));
  const cache = overrides.cache || new Map();
  const service = createLeaderboardService({
    doRequest,
    getSeasonCatalog,
    leaderboardCache: cache,
    cacheDuration: overrides.cacheDuration ?? 60_000,
  });
  return { service, calls, cache };
}

test("fetches and maps the leaderboard for a region, defaulting to the current season", async () => {
  const { service, calls } = makeService();
  const result = await service.getLeaderboard({ platform: "pc-eu", gameMode: "squad-fpp" });
  assert.strictEqual(result.platform, "pc-eu");
  assert.strictEqual(result.gameMode, "squad-fpp");
  assert.strictEqual(result.seasonId, "s-current");
  assert.strictEqual(result.entries[0].name, "Alpha");
  assert.match(calls.urls[0], /\/shards\/pc-eu\/leaderboards\/s-current\/squad-fpp$/);
});

test("falls back to the default region for unknown platforms", async () => {
  const { service, calls } = makeService();
  const result = await service.getLeaderboard({ platform: "steam", gameMode: "solo", seasonId: "s1" });
  assert.strictEqual(result.platform, "pc-na");
  assert.match(calls.urls[0], /\/shards\/pc-na\/leaderboards\/s1\/solo$/);
});

test("serves cached data within the TTL without re-fetching", async () => {
  let hits = 0;
  const { service } = makeService({ doRequest: async () => { hits += 1; return rawPayload; } });
  await service.getLeaderboard({ platform: "pc-na", gameMode: "solo", seasonId: "s1" });
  await service.getLeaderboard({ platform: "pc-na", gameMode: "solo", seasonId: "s1" });
  assert.strictEqual(hits, 1);
});

test("falls back to stale cache when a refetch fails", async () => {
  const cache = new Map();
  let call = 0;
  const doRequest = async () => {
    call += 1;
    if (call === 1) return rawPayload;
    throw new Error("Rate Limit Reached");
  };
  const { service } = makeService({ doRequest, cache, cacheDuration: -1 }); // negative TTL forces a refetch each call
  const first = await service.getLeaderboard({ platform: "pc-eu", gameMode: "duo", seasonId: "s1" });
  const second = await service.getLeaderboard({ platform: "pc-eu", gameMode: "duo", seasonId: "s1" });
  assert.strictEqual(second.entries[0].name, first.entries[0].name);
});

test("getSeasons returns the catalog", async () => {
  const { service } = makeService();
  const seasons = await service.getSeasons();
  assert.strictEqual(seasons.currentSeasonId, "s-current");
});

const board = { platform: "pc-eu", gameMode: "squad-fpp", seasonId: "s1" };
const MIN = 60 * 1000;

const withClock = (t, start = Date.UTC(2026, 11, 29)) => {
  const clock = { now: start };
  t.mock.method(Date, "now", () => clock.now);
  t.mock.method(console, "log", () => {});
  return clock;
};

test("a board says when it came from PUBG, also when it is served again later", async (t) => {
  const clock = withClock(t);
  const { service } = makeService({ cacheDuration: 120 * MIN });
  const first = await service.getLeaderboard(board);
  assert.strictEqual(first.fetchedAt, clock.now);

  const fetchedAt = clock.now;
  clock.now += 119 * MIN;
  const later = await service.getLeaderboard(board);
  assert.strictEqual(later.fetchedAt, fetchedAt);
  assert.strictEqual(later.stale, undefined, "within its two hours it is the current copy");
});

test("an older copy served because PUBG did not answer says so and keeps its own time", async (t) => {
  const clock = withClock(t);
  let fail = false;
  const { service } = makeService({
    cacheDuration: 120 * MIN,
    doRequest: async () => {
      if (fail) throw Object.assign(new Error("Rate Limit Reached"), { status: 429 });
      return rawPayload;
    },
  });
  const fetchedAt = clock.now;
  await service.getLeaderboard(board);

  fail = true;
  clock.now += 72 * 60 * MIN;
  const old = await service.getLeaderboard(board);
  assert.strictEqual(old.stale, true);
  assert.strictEqual(old.fetchedAt, fetchedAt);
  assert.strictEqual(old.entries[0].name, "Alpha");

  fail = false;
  const fresh = await service.getLeaderboard(board);
  assert.strictEqual(fresh.stale, undefined, "the mark belongs to the answer, not to the stored board");
  assert.strictEqual(fresh.fetchedAt, clock.now);
});

test("a failure that is news leaves its stack in the log although an older board was served", async (t) => {
  withClock(t);
  const logged = t.mock.method(console, "error", () => {});
  let broken = false;
  const { service } = makeService({
    cacheDuration: -1,
    doRequest: async () => {
      if (broken) throw new TypeError("odd shape");
      return rawPayload;
    },
  });
  await service.getLeaderboard(board);
  broken = true;
  assert.strictEqual((await service.getLeaderboard(board)).stale, true);
  assert.strictEqual(logged.mock.callCount(), 1);
  assert.match(logged.mock.calls[0].arguments[0], /TypeError: odd shape\n\s+at /);
});

test("visitors asking for one board at the same time share one request", async () => {
  let asked = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { service } = makeService({ doRequest: async () => { asked += 1; await gate; return rawPayload; } });
  const answers = Promise.all(Array.from({ length: 30 }, () => service.getLeaderboard(board)));
  await new Promise((resolve) => setImmediate(resolve));
  release();
  assert.strictEqual((await answers).length, 30);
  assert.strictEqual(asked, 1);
});

test("a failed request is not shared with the visitors who come after it", async () => {
  let asked = 0;
  const { service } = makeService({
    doRequest: async () => {
      asked += 1;
      if (asked === 1) throw Object.assign(new Error("PUBG API Error"), { status: 503 });
      return rawPayload;
    },
  });
  await assert.rejects(service.getLeaderboard(board), (error) => error.status === 503);
  assert.strictEqual((await service.getLeaderboard(board)).entries.length, 1);
});

// Rows that are gone after a change on PUBG's side would otherwise look like a
// season nobody plays, for two hours.
test("an empty board is never kept and never replaces a good one", async (t) => {
  const clock = withClock(t);
  let raw = { included: [] };
  let asked = 0;
  const { service, cache } = makeService({ cacheDuration: 120 * MIN, doRequest: async () => { asked += 1; return raw; } });

  assert.deepStrictEqual((await service.getLeaderboard(board)).entries, []);
  assert.strictEqual(cache.size, 0);

  raw = rawPayload;
  await service.getLeaderboard(board);
  assert.strictEqual(asked, 2);

  raw = { included: [] };
  clock.now += 121 * MIN;
  const kept = await service.getLeaderboard(board);
  assert.strictEqual(kept.entries[0].name, "Alpha");
  assert.strictEqual(kept.stale, true);
});

test("the season list is the one of the shard behind a region or platform", async () => {
  const asked = [];
  const { service } = makeService({ getSeasonCatalog: async (shard) => { asked.push(shard); return { currentSeasonId: "s" }; } });
  for (const platform of ["pc-eu", "pc-kakao", "steam", "psn", "xbl", undefined]) await service.getSeasons(platform);
  assert.deepStrictEqual(asked, ["steam", "steam", "steam", "psn", "xbox", "steam"]);
});
