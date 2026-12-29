process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_test_key";

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { createCensusController } = require("../controllers/census");
const { recordDbError, recordDbOk, __resetDbHealth } = require("../modules/db/health");
const { ROW_MIN_LOBBIES } = require("../modules/tierCensus/lobbyMix");
const { __setPool } = require("../modules/db/pool");
const { __resetTierCensusStore } = require("../modules/tierCensus/pgStore");

const TOKEN = "a-census-token";

function makeRes() {
  return {
    statusCode: null,
    body: null,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    set(name, value) { this.headers[name] = value; return this; },
  };
}

const deferred = () => {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
};

const collected = (over = {}) => ({
  windowDate: "2026-08-30", matchesSeen: 1100, rankedMatches: 124, matchesFailed: 3,
  playersFailed: 2, observations: new Array(1860), stored: 1858, calls: 1861,
  rateLimited: 0, aborted: false, ...over,
});

const SEASON = "division.bro.official.pc-2018-42";

const coverage = (over = {}) => ({
  matches: 0, accounts: 0, windows: 0, metricWindows: 0, firstDate: null, lastDate: null, ...over,
});

const build = (over = {}) => createCensusController({
  collect: async () => collected(),
  readWindow: async () => [],
  readCoverage: async () => coverage(),
  readLatestSeason: async () => null,
  readRankPoints: async () => [],
  readLobbyCounts: async () => [],
  readLobbyTiers: async () => [],
  readClosedDays: async () => [],
  closeDay: async () => true,
  currentSeason: async () => SEASON,
  // Stubbed in the shared builder rather than per test: the real ones reach
  // PUBG's catalog and the season-dates file, and no unit test here wants
  // either. The tests about a rollover set them explicitly.
  previousSeason: async () => null,
  startDateOf: () => null,
  endDateOf: () => null,
  token: () => TOKEN,
  ...over,
});

const authed = { headers: { authorization: `Bearer ${TOKEN}` } };

// Thirty distinct lobbies (ROW_MIN_LOBBIES), each with the same composition,
// so every tier's row clears the publishability gate and the pooled mix
// is a clean, predictable reading of the same rows the tier bars use.
const windowRows = () => {
  const rows = [];
  const seats = [
    "bronze", "bronze", "silver", "silver", "gold", "gold",
    "platinum", "platinum", "diamond", null,
  ];
  for (let i = 1; i <= ROW_MIN_LOBBIES; i += 1) {
    const matchId = `lobby-${i}`;
    for (const tier of seats) rows.push({ matchId, tier });
  }
  return rows;
};

// A tier value whose string conversion throws, so lobbyMix's `String(tier)`
// blows up while the tier-bucketing code beside it -- which only ever
// compares tiers with `===` or `??`, never converts them -- does not.
// This is the only way to make the real (unmockable) lobbyMix throw without
// also taking the tier shares down with it.
const poisonedTier = {
  toString() { throw new Error("malformed tier"); },
  valueOf() { throw new Error("malformed tier"); },
};
const brokenRows = [{ matchId: "broken-1", tier: poisonedTier }];

const bodyOf = async (controller) => {
  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);
  return res.body;
};

const distributionFor = async (rows) => {
  const controller = build({
    readWindow: async () => rows ?? brokenRows,
    readCoverage: async () => coverage({
      windows: 10, matches: ROW_MIN_LOBBIES, firstDate: "2026-08-01", lastDate: "2026-08-30",
    }),
  });
  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);
  return res.body;
};

// The health signal is module state, and the distribution cache keys its TTL off
// it, so a test that left it failing would change what the next one caches.
beforeEach(() => __resetDbHealth());

test("an unauthorised run request is a 404 and never reaches the collector", async () => {
  let called = false;
  const controller = build({ collect: async () => { called = true; return collected(); } });
  const res = makeRes();

  await controller.runCensus({ headers: {} }, res);

  assert.equal(res.statusCode, 404);
  assert.equal(called, false);
});

test("an unset token shuts the route rather than opening it", async () => {
  const controller = build({ token: () => undefined });
  const res = makeRes();
  await controller.runCensus(authed, res);
  assert.equal(res.statusCode, 404);
});

// The point of the rewrite. Render's proxy closes the connection at thirty
// minutes and a run takes longer, so the response cannot wait for the result.
test("the run request is answered while the collection is still going", async () => {
  const gate = deferred();
  const controller = build({ collect: () => gate.promise });
  const res = makeRes();

  await controller.runCensus(authed, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.started, true);
  assert.ok(res.body.data.runId, "the poller needs a run id");

  gate.resolve(collected());
  await controller.__idle();
});

test("a second run request does not start a second collection", async () => {
  const gate = deferred();
  let calls = 0;
  const controller = build({ collect: () => { calls += 1; return gate.promise; } });

  await controller.runCensus(authed, makeRes());
  const second = makeRes();
  await controller.runCensus(authed, second);

  assert.equal(second.body.data.started, false);
  assert.match(second.body.data.reason, /already running/i);
  assert.equal(calls, 1);

  gate.resolve(collected());
  await controller.__idle();
});

test("status is idle before anything has run", async () => {
  const res = makeRes();
  await build().getStatus(authed, res);
  assert.equal(res.body.data.state, "idle");
});

test("status is not public -- it would leak that the route exists", async () => {
  const res = makeRes();
  await build().getStatus({ headers: {} }, res);
  assert.equal(res.statusCode, 404);
});

test("status carries the finished run so the job can judge it", async () => {
  const controller = build();
  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  const res = makeRes();
  await controller.getStatus(authed, res);

  assert.equal(res.body.data.state, "done");
  assert.equal(res.body.data.result.windowDate, "2026-08-30");
  assert.equal(res.body.data.result.stored, 1858);
  assert.equal(res.body.data.result.rankedMatches, 124);
});

// A failure has to be visible to the job, not swallowed into a cheerful 200.
test("status reports a run that failed", async () => {
  const controller = build({ collect: async () => { throw new Error("no season"); } });
  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  const res = makeRes();
  await controller.getStatus(authed, res);
  assert.equal(res.body.data.state, "error");
  assert.match(res.body.data.message, /no season/);
});

test("the run result does not ship the raw observations", async () => {
  const controller = build();
  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  const res = makeRes();
  await controller.getStatus(authed, res);
  assert.equal(res.body.data.result.observations, undefined,
    "1860 rows have no business in a status poll");
  assert.equal(res.body.data.result.observed, 1860, "but the count does");
});

test("the distribution stays public and keeps its envelope", async () => {
  const controller = build({
    readWindow: async () => ([
      { matchId: "m1", tier: "gold" }, { matchId: "m1", tier: "gold" },
      { matchId: "m2", tier: "platinum" }, { matchId: "m2", tier: null },
    ]),
    readCoverage: async () => ({ matches: 2, accounts: 4, windows: 1, firstDate: "2026-08-30", lastDate: "2026-08-30" }),
  });
  const res = makeRes();

  await controller.getDistribution({ query: {} }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.accounts, 4);
  assert.equal(res.body.data.matches, 2);
  const tiers = Object.fromEntries(res.body.data.tiers.map((t) => [t.tier, t.count]));
  assert.deepEqual(tiers, { gold: 2, platinum: 1, unranked: 1 });
});

test("a thin sample is not published as if it were a measurement", async () => {
  const controller = build({
    readWindow: async () => ([{ matchId: "m1", tier: "gold" }]),
    readCoverage: async () => ({ matches: 1, accounts: 1, windows: 1, firstDate: "2026-08-30", lastDate: "2026-08-30" }),
  });
  const res = makeRes();

  await controller.getDistribution({ query: {} }, res);

  assert.equal(res.body.data.tiers[0].publishable, false);
});

// --- going on with a day that was cut short ---

test("the run hands the collector a way to ask how much of each lobby is stored", async () => {
  let options = null;
  const asked = [];
  const controller = build({
    collect: async (o) => { options = o; return collected(); },
    readLobbyCounts: async (q) => { asked.push(q); return [{ matchId: "m1", players: 15 }]; },
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  // The season is the one the collector settled on for that day, which is not
  // always the one the run opened with.
  assert.deepEqual(await options.lobbiesHeld("2026-09-08", "division.bro.official.pc-2018-41"), [{ matchId: "m1", players: 15 }]);
  assert.deepEqual(asked, [{
    shard: "steam",
    seasonId: "division.bro.official.pc-2018-41",
    windowDate: "2026-09-08",
  }]);
});

test("the run hands the collector the ledger to read and to write", async () => {
  let options = null;
  const asked = [];
  const written = [];
  const controller = build({
    collect: async (o) => { options = o; return collected(); },
    readClosedDays: async (q) => { asked.push(q); return [{ windowDate: "2026-08-30", seasonId: SEASON, refused: false }]; },
    closeDay: async (day) => { written.push(day); return true; },
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.deepEqual(await options.closedDays(["2026-08-29", "2026-08-30"]), ["2026-08-30"]);
  assert.deepEqual(asked, [{ shard: "steam", days: ["2026-08-29", "2026-08-30"] }]);

  await options.closeDay({ windowDate: "2026-08-31", seasonId: SEASON, lobbies: 126 });
  assert.deepEqual(written, [{ shard: "steam", windowDate: "2026-08-31", seasonId: SEASON, lobbies: 126 }]);
});

test("with every day in the ledger a real run asks PUBG for nothing", async (t) => {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url) => { asked.push(url); throw new Error("no network in tests"); });
  const controller = build({
    collect: undefined,
    readClosedDays: async ({ days }) => days.map((windowDate) => ({ windowDate, seasonId: SEASON, refused: false })),
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  const res = makeRes();
  await controller.getStatus(authed, res);
  assert.equal(res.body.data.result.skipped, true);
  assert.match(res.body.data.result.skipReason, /nothing in reach/);
  assert.deepEqual(asked, []);
});

// A day finished under the old season stays finished when the calendar moves
// on, or the same lobbies would be stored a second time under the new one.
test("a finished day is closed whichever season it was filed under", async () => {
  let options = null;
  const controller = acrossTheReset({
    collect: async (o) => { options = o; return collected(); },
    readClosedDays: async () => [{ windowDate: "2026-09-12", seasonId: "division.bro.official.pc-2018-42", refused: false }],
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(options.seasonFor("2026-09-12"), "division.bro.official.pc-2018-43");
  assert.deepEqual(await options.closedDays(["2026-09-12"]), ["2026-09-12"]);
});

// Once the owner corrects the date, the rule names another season for the same
// day, and then it has to be collected after all.
test("a refused day is closed only for the season it was refused under", async () => {
  const closedUnder = async (refusedSeason) => {
    let options = null;
    const controller = acrossTheReset({
      collect: async (o) => { options = o; return collected(); },
      readClosedDays: async () => [{ windowDate: "2026-09-08", seasonId: refusedSeason, refused: true }],
    });
    await controller.runCensus(authed, makeRes());
    await controller.__idle();
    return options.closedDays(["2026-09-08"]);
  };

  // The rule files 8 September under Season 42.
  assert.deepEqual(await closedUnder("division.bro.official.pc-2018-42"), ["2026-09-08"]);
  assert.deepEqual(await closedUnder("division.bro.official.pc-2018-43"), []);
});

test("status says when a day was refused", async () => {
  const controller = build({
    collect: async () => collected({ stored: 0, skipped: true, refused: true, skipReason: "most players have no tier" }),
  });
  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  const res = makeRes();
  await controller.getStatus(authed, res);
  assert.equal(res.body.data.result.refused, true);
  assert.equal(res.body.data.result.skipReason, "most players have no tier");
});

test("status says how far the day got", async () => {
  const controller = build({
    collect: async () => collected({ seasonId: SEASON, lobbies: 67, finished: false }),
  });
  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  const res = makeRes();
  await controller.getStatus(authed, res);
  assert.equal(res.body.data.result.seasonId, SEASON);
  assert.equal(res.body.data.result.lobbies, 67);
  assert.equal(res.body.data.result.finished, false);
});

// The only path an observation has into Postgres. Nothing else in the run
// would notice it missing: the collector logs no batch, the status reports the
// zero it was handed, and the job's "stored no rows" check would be the first
// thing to speak up -- an hour of quota later.
test("the run hands the collector somewhere to put what it reads", async () => {
  let options = null;
  const written = [];
  const controller = build({
    collect: async (o) => { options = o; return collected(); },
    store: async (batch) => { written.push(batch); return batch.length; },
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(typeof options.onObservations, "function", "the collector was given nowhere to write");
  assert.equal(await options.onObservations([{ accountId: "a" }]), 1);
  assert.deepEqual(written, [[{ accountId: "a" }]]);
});

test("a skipped run says so instead of looking like an empty one", async () => {
  const controller = build({
    collect: async () => collected({
      matchesSeen: 0, rankedMatches: 0, observations: [], stored: 0, calls: 1, skipped: true,
    }),
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  const res = makeRes();
  await controller.getStatus(authed, res);
  assert.equal(res.body.data.state, "done");
  assert.equal(res.body.data.result.skipped, true);
  assert.equal(res.body.data.result.stored, 0);
});

// Two runs skip: one over a day already in the table, one over a day no season
// owns. They cost different things and mean different things, and the job's
// log is the only place anyone will look.
test("a skipped run says why it skipped", async () => {
  const controller = build({
    collect: async () => collected({
      matchesSeen: 0, rankedMatches: 0, observations: [], stored: 0, calls: 1,
      skipped: true, skipReason: "no season owns this window",
    }),
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  const res = makeRes();
  await controller.getStatus(authed, res);
  assert.equal(res.body.data.result.skipReason, "no season owns this window");
});

test("an ordinary run is not reported as skipped", async () => {
  const controller = build();
  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  const res = makeRes();
  await controller.getStatus(authed, res);
  assert.equal(res.body.data.result.skipped, false);
});

// --- one day as a file ---

const ONE_DAY = { day: "2026-12-27", season: "division.bro.official.pc-2018-44" };

test("hands the job one day as tier counts per lobby", async () => {
  const asked = [];
  const controller = build({ readLobbyTiers: async (q) => { asked.push(q); return [{ gold: 9, silver: 6 }]; } });
  const res = makeRes();

  await controller.getLobbies({ ...authed, query: ONE_DAY }, res);

  assert.deepEqual(asked, [{ shard: "steam", seasonId: ONE_DAY.season, windowDate: ONE_DAY.day }]);
  assert.deepEqual(res.body, {
    status: 200,
    data: {
      shard: "steam", seasonId: ONE_DAY.season, windowDate: ONE_DAY.day, perMatch: 15,
      lobbies: [{ gold: 9, silver: 6 }],
    },
  });
});

// It reads a day of rows on every call, so it is not for the public.
test("one day's lobbies are not public, and a malformed question never reaches the database", async () => {
  let asked = 0;
  const controller = build({ readLobbyTiers: async () => { asked += 1; return []; } });

  const stranger = makeRes();
  await controller.getLobbies({ headers: {}, query: ONE_DAY }, stranger);
  assert.equal(stranger.statusCode, 404);

  for (const query of [{}, { ...ONE_DAY, day: "yesterday" }, { ...ONE_DAY, season: "44" }, { ...ONE_DAY, day: ["2026-12-27"] }]) {
    const res = makeRes();
    await controller.getLobbies({ ...authed, query }, res);
    assert.equal(res.statusCode, 422);
  }
  assert.equal(asked, 0);
});

test("the routes the nightly job calls exist", () => {
  const routes = [];
  const add = (method) => (route, handler) => { assert.equal(typeof handler, "function", route); routes.push(`${method} ${route}`); };
  require("../routes/census")({ get: add("GET"), post: add("POST") });
  assert.deepEqual(routes.sort(), [
    "GET /api/census/distribution", "GET /api/census/lobbies", "GET /api/census/status", "POST /api/census/run",
  ]);
});

// --- which season the census is about ---
//
// It was a hardcoded id with an env override. Ranked resets roughly every
// three months, and the first reset would have had the collector writing the
// new season's tiers into the old season's bucket while the page went on
// serving the old one for ever.

test("collects into the season PUBG says is current", async () => {
  let options = null;
  const controller = build({
    collect: async (o) => { options = o; return collected(); },
    currentSeason: async () => "division.bro.official.pc-2018-43",
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(options.seasonId, "division.bro.official.pc-2018-43");
});

// The escape hatch. If PUBG's own catalog is ever wrong about which season is
// current, this is what fixes it without a deploy.
test("an explicit override beats the catalog", async () => {
  const previous = process.env.PUBG_CENSUS_SEASON;
  process.env.PUBG_CENSUS_SEASON = "division.bro.official.pc-2018-41";
  try {
    let options = null;
    const controller = build({
      collect: async (o) => { options = o; return collected(); },
      currentSeason: async () => "division.bro.official.pc-2018-43",
    });

    await controller.runCensus(authed, makeRes());
    await controller.__idle();

    assert.equal(options.seasonId, "division.bro.official.pc-2018-41");
  } finally {
    if (previous === undefined) delete process.env.PUBG_CENSUS_SEASON;
    else process.env.PUBG_CENSUS_SEASON = previous;
  }
});

// A catalog lookup that fails is not worth an hour of quota. The last known
// season is wrong for at most one run, and a run is what fixes it.
test("a catalog that cannot answer does not stop the run", async () => {
  let options = null;
  const controller = build({
    collect: async (o) => { options = o; return collected(); },
    currentSeason: async () => { throw new Error("PUBG API error: 503"); },
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.ok(options, "the run should still have started");
  assert.match(options.seasonId, /^division\.bro\.official\.pc-\d{4}-\d+$/);
});

// --- the two days a rollover touches ---
//
// The sample is two days old, so for the first days of a season the day being
// collected was played under the previous one. Tagging it with the season that
// opened this morning reads every one of those players as unranked and stores
// a day of sample as a measurement of nothing.

const acrossTheReset = (over = {}) => build({
  currentSeason: async () => "division.bro.official.pc-2018-43",
  previousSeason: async () => "division.bro.official.pc-2018-42",
  startDateOf: () => "2026-09-10T08:30:00Z",
  ...over,
});

test("measures a sample day from before the reset against the season it was played in", async () => {
  let options = null;
  const controller = acrossTheReset({ collect: async (o) => { options = o; return collected(); } });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(options.seasonFor("2026-09-08"), "division.bro.official.pc-2018-42");
});

test("measures a sample day after the reset against the new season", async () => {
  let options = null;
  const controller = acrossTheReset({ collect: async (o) => { options = o; return collected(); } });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(options.seasonFor("2026-09-12"), "division.bro.official.pc-2018-43");
});

test("leaves the day the season opened to neither season", async () => {
  let options = null;
  const controller = acrossTheReset({ collect: async (o) => { options = o; return collected(); } });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(options.seasonFor("2026-09-10"), null);
});

// 2026-11-04: the catalog had moved to 44 before the morning run, the dates file
// had no 44 entry yet, and a day of Season 43 lobbies went in as Season 44. The
// end of 43 was in the file all along.
test("with no start date for the new season, attributes sample days by the old season's end", async () => {
  let options = null;
  const controller = build({
    collect: async (o) => { options = o; return collected(); },
    currentSeason: async () => "division.bro.official.pc-2018-44",
    previousSeason: async () => "division.bro.official.pc-2018-43",
    startDateOf: () => null,
    endDateOf: (id) => (id === "division.bro.official.pc-2018-43" ? "2026-11-04T00:00:00Z" : null),
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(options.seasonFor("2026-11-02"), "division.bro.official.pc-2018-43");
  assert.equal(options.seasonFor("2026-11-04"), null);
  assert.equal(options.seasonFor("2026-11-05"), "division.bro.official.pc-2018-44");
});

// The override means "collect for exactly this season", which is also how a
// day lost to the rule above can be backfilled by hand.
test("an override pins every window to the season it names", async () => {
  const previous = process.env.PUBG_CENSUS_SEASON;
  process.env.PUBG_CENSUS_SEASON = "division.bro.official.pc-2018-42";
  try {
    let options = null;
    const controller = acrossTheReset({ collect: async (o) => { options = o; return collected(); } });

    await controller.runCensus(authed, makeRes());
    await controller.__idle();

    assert.equal(options.seasonFor("2026-09-10"), "division.bro.official.pc-2018-42");
    assert.equal(options.seasonFor("2026-09-12"), "division.bro.official.pc-2018-42");
  } finally {
    if (previous === undefined) delete process.env.PUBG_CENSUS_SEASON;
    else process.env.PUBG_CENSUS_SEASON = previous;
  }
});

// Same posture as the current-season lookup beside it: a catalog that cannot
// answer costs the rule its previous season, not the run.
test("a catalog that cannot name the previous season still collects the new one", async () => {
  let options = null;
  const controller = acrossTheReset({
    collect: async (o) => { options = o; return collected(); },
    previousSeason: async () => { throw new Error("PUBG API error: 503"); },
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(options.seasonFor("2026-09-12"), "division.bro.official.pc-2018-43");
  assert.equal(options.seasonFor("2026-09-08"), null, "an unattributable day is skipped, not guessed");
});

// The last-resort season, reached only when the catalog cannot be asked. It is
// a hardcoded id, so it goes stale in exactly one place and on exactly one
// day: the rollover. season-dates.json is updated by hand for that same
// rollover, which makes it the thing to check against.
test("the last-resort season is the newest one the dates file knows about", async () => {
  const config = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "json", "season-dates.json"), "utf8"),
  );
  const newest = Object.keys(config.seasons).sort(
    (a, b) => Number(a.match(/(\d+)$/)[1]) - Number(b.match(/(\d+)$/)[1]),
  ).pop();

  let options = null;
  const controller = build({
    collect: async (o) => { options = o; return collected(); },
    currentSeason: async () => { throw new Error("PUBG API error: 503"); },
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(options.seasonId, newest);
});

// Between a reset and the deploy that raises it, the last-resort season is the
// one that has just ended. Its table is closed: a day of the new season stored
// there would change final numbers and be lost to the new one.
test("the last-resort season takes no day after its own end", async () => {
  let options = null;
  const controller = build({
    collect: async (o) => { options = o; return collected(); },
    currentSeason: async () => { throw new Error("PUBG API error: 503"); },
    startDateOf: () => "2026-11-04T08:30:00Z",
    endDateOf: () => "2027-01-06T00:00:00Z",
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(options.seasonFor("2027-01-05"), options.seasonId);
  assert.equal(options.seasonFor("2027-01-06"), null);
  assert.equal(options.seasonFor("2027-01-07"), null);
});

// PUBG has the last word on which season is running. If it keeps one open past
// the date in the file, those days are real days of it.
test("a season PUBG still calls current keeps its days past the recorded end", async () => {
  let options = null;
  const controller = build({
    collect: async (o) => { options = o; return collected(); },
    currentSeason: async () => "division.bro.official.pc-2018-44",
    startDateOf: () => "2026-11-04T08:30:00Z",
    endDateOf: () => "2027-01-06T00:00:00Z",
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(options.seasonFor("2027-01-09"), "division.bro.official.pc-2018-44");
});

test("asks the catalog once for the run, not once per player", async () => {
  let asked = 0;
  const controller = build({
    currentSeason: async () => { asked += 1; return SEASON; },
  });

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  assert.equal(asked, 1);
});

// --- what the page reads across a season boundary ---

test("serves the current season once it has enough days behind it", async () => {
  const controller = build({
    currentSeason: async () => "division.bro.official.pc-2018-43",
    readCoverage: async () => coverage({ windows: 4, matches: 500, firstDate: "2026-09-10", lastDate: "2026-09-13" }),
    readLatestSeason: async () => "division.bro.official.pc-2018-42",
  });

  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);

  assert.equal(res.body.data.seasonId, "division.bro.official.pc-2018-43");
  assert.equal(res.body.data.current, true);
});

// The first days of a season are a real measurement of a transient state:
// almost nobody has placed. As an answer to "where do players sit" it misleads,
// so the finished season stands until the new one has three days behind it.
test("a season too new to mean anything falls back to the last one with data", async () => {
  const asked = [];
  const controller = build({
    currentSeason: async () => "division.bro.official.pc-2018-43",
    readCoverage: async ({ seasonId }) => {
      asked.push(seasonId);
      return seasonId === "division.bro.official.pc-2018-43"
        ? coverage({ windows: 1, matches: 90 })
        : coverage({ windows: 7, matches: 900, firstDate: "2026-09-02", lastDate: "2026-09-08" });
    },
    readLatestSeason: async () => "division.bro.official.pc-2018-42",
    readWindow: async () => [{ matchId: "m1", tier: "gold" }],
  });

  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);

  assert.equal(res.body.data.seasonId, "division.bro.official.pc-2018-42");
  assert.equal(res.body.data.current, false, "the page has to be able to say so");
  assert.deepEqual(asked, ["division.bro.official.pc-2018-43", "division.bro.official.pc-2018-42"]);
});

// The store cannot work out on its own which season it must not answer with,
// and on a rollover day the new season is the one holding the newest row.
test("tells the store which season it is stepping off, and how thin is too thin", async () => {
  let asked = null;
  const controller = build({
    currentSeason: async () => "division.bro.official.pc-2018-43",
    readCoverage: async () => coverage({ windows: 1, matches: 90 }),
    readLatestSeason: async (query) => { asked = query; return null; },
  });

  await controller.getDistribution({ query: {} }, makeRes());

  assert.deepEqual(asked, {
    shard: "steam",
    exclude: "division.bro.official.pc-2018-43",
    minWindows: 3,
  });
});

test("does not fall back when there is nothing older to fall back to", async () => {
  const controller = build({
    currentSeason: async () => "division.bro.official.pc-2018-43",
    readCoverage: async () => coverage({ windows: 1 }),
    readLatestSeason: async () => null,
  });

  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);

  assert.equal(res.body.data.seasonId, "division.bro.official.pc-2018-43");
  assert.equal(res.body.data.current, true);
});

test("does not fall back onto the season it is already serving", async () => {
  let coverageCalls = 0;
  const controller = build({
    currentSeason: async () => SEASON,
    readCoverage: async () => { coverageCalls += 1; return coverage({ windows: 2 }); },
    readLatestSeason: async () => SEASON,
  });

  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);

  assert.equal(res.body.data.seasonId, SEASON);
  assert.equal(res.body.data.current, true);
  assert.equal(coverageCalls, 1, "the same season must not be read twice");
});

// --- how old the season was when it was measured ---

const measuredTo = (lastDate, over = {}) => build({
  currentSeason: async () => "division.bro.official.pc-2018-45",
  readCoverage: async () => coverage({ windows: 7, matches: 900, firstDate: "2027-01-07", lastDate }),
  ...over,
});

test("says how many days into the season the newest sample is", async () => {
  const body = await bodyOf(measuredTo("2027-01-13", { startDateOf: () => "2027-01-06T08:30:00Z" }));
  // Of the sample, not of today: a number that moved by itself would make the
  // nightly job commit an unchanged reading every day.
  assert.equal(body.data.seasonDay, 7);
});

test("counts a new season nobody has recorded yet from the old one's end", async () => {
  const body = await bodyOf(measuredTo("2027-01-13", {
    previousSeason: async () => "division.bro.official.pc-2018-44",
    endDateOf: (id) => (id === "division.bro.official.pc-2018-44" ? "2027-01-06T00:00:00Z" : null),
  }));
  assert.equal(body.data.seasonDay, 7);
});

test("leaves the season's age out rather than guess it", async () => {
  assert.equal((await bodyOf(measuredTo("2027-01-13"))).data.seasonDay, null);
  assert.equal((await bodyOf(measuredTo("2027-01-13", {
    previousSeason: async () => { throw new Error("PUBG API error: 503"); },
  }))).data.seasonDay, null);

  // An older season on the page: the season below the current one is this one.
  const body = await bodyOf(measuredTo("2027-01-05", {
    readCoverage: async ({ seasonId }) => (seasonId.endsWith("45") ? coverage({ windows: 1 }) : coverage({ windows: 7, lastDate: "2027-01-05" })),
    readLatestSeason: async () => "division.bro.official.pc-2018-44",
    previousSeason: async () => "division.bro.official.pc-2018-44",
    endDateOf: () => "2027-01-06T00:00:00Z",
  }));
  assert.equal(body.data.current, false);
  assert.equal(body.data.seasonDay, null);
});

// --- the RP table the player page reads ---

const ladder = (n = 400) => Array.from({ length: n }, (_, i) => 1000 + i * 6);

test("ships the RP standing at each whole percentile", async () => {
  const controller = build({
    readCoverage: async () => coverage({ windows: 7, matches: 300 }),
    readRankPoints: async () => ladder(),
  });

  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);

  const table = res.body.data.rpPercentiles;
  assert.equal(table.length, 101);
  assert.ok(table[0] > table[100], "index 0 must be the top of the ladder");
});

test("asks for the rank points of the season it is serving", async () => {
  const asked = [];
  const controller = build({
    currentSeason: async () => "division.bro.official.pc-2018-43",
    readCoverage: async ({ seasonId }) =>
      seasonId.endsWith("43") ? coverage({ windows: 1 }) : coverage({ windows: 7 }),
    readLatestSeason: async () => "division.bro.official.pc-2018-42",
    readRankPoints: async (query) => { asked.push(query); return ladder(); },
  });

  await controller.getDistribution({ query: { days: 7 } }, makeRes());

  // The fallback season, not the current one: a standing has to be measured
  // against the same ladder the page is showing.
  assert.deepEqual(asked, [{ shard: "steam", seasonId: "division.bro.official.pc-2018-42", days: 7 }]);
});

// A sample too thin to cut into percentiles ships no table at all rather than
// one built from a handful of people.
test("ships no table when there is not enough to cut", async () => {
  const controller = build({
    readCoverage: async () => coverage({ windows: 7 }),
    readRankPoints: async () => [2400, 2500, 2600],
  });

  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);
  assert.equal(res.body.data.rpPercentiles, null);
});

test("survives a store that cannot answer for the rank points", async () => {
  const controller = build({
    readCoverage: async () => coverage({ windows: 7 }),
    readRankPoints: async () => { throw new Error("connection terminated unexpectedly"); },
  });

  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);

  // The tier bars are the point of this endpoint; the RP table is an extra.
  assert.equal(res.body.status, 200);
  assert.equal(res.body.data.rpPercentiles, null);
  assert.ok(Array.isArray(res.body.data.tiers));
});


// The endpoint used to read the raw observations on every request -- two queries
// returning one row per sampled account. That is what spent the project's
// monthly Neon transfer allowance in ten days.
test("the published result is built once and then served from cache", async () => {
  let reads = 0;
  const controller = build({
    readWindow: async () => { reads += 1; return [{ matchId: 1, tier: "gold" }]; },
  });

  const first = makeRes();
  await controller.getDistribution({ query: {} }, first);
  const second = makeRes();
  await controller.getDistribution({ query: {} }, second);

  assert.equal(reads, 1, "the second visitor costs no database read");
  assert.deepEqual(second.body, first.body, "and is served the same answer");
  assert.match(first.headers["Cache-Control"], /^public, max-age=3600, stale-while-revalidate=3600$/);
});

test("callers arriving together share one read", async () => {
  let reads = 0;
  const controller = build({
    readWindow: async () => {
      reads += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return [{ matchId: 1, tier: "gold" }];
    },
  });

  const responses = [makeRes(), makeRes(), makeRes()];
  await Promise.all(responses.map((res) => controller.getDistribution({ query: {} }, res)));

  assert.equal(reads, 1, "one read for the whole burst");
  responses.forEach((res) => assert.equal(res.statusCode, 200));
});

test("each window width is cached on its own", async () => {
  const asked = [];
  const controller = build({
    readWindow: async ({ days }) => { asked.push(days); return []; },
  });

  await controller.getDistribution({ query: { days: 7 } }, makeRes());
  await controller.getDistribution({ query: { days: 14 } }, makeRes());
  await controller.getDistribution({ query: { days: 7 } }, makeRes());

  assert.deepEqual(asked, [7, 14], "the repeat of 7 is the only one served from cache");
});

// All three census queries bind days to $3::int. A fraction reaches Postgres as
// "1.5", fails the cast, and is recorded as a database failure -- so an
// unauthenticated query string could make /healthz report the database down and
// drop recent searches to the committed JSON.
test("a fractional day count is rounded rather than handed to Postgres", async () => {
  const asked = [];
  const controller = build({
    readWindow: async ({ days }) => { asked.push(days); return []; },
  });

  await controller.getDistribution({ query: { days: "1.5" } }, makeRes());

  assert.deepEqual(asked, [2], "the window has to be a whole number of days");
});

test("a day count that is not a number falls back to the default", async () => {
  const asked = [];
  const controller = build({
    readWindow: async ({ days }) => { asked.push(days); return []; },
  });

  await controller.getDistribution({ query: { days: "; DROP TABLE" } }, makeRes());
  await controller.getDistribution({ query: { days: ["3", "9"] } }, makeRes());

  assert.ok(asked.every(Number.isInteger), `got ${asked.join(", ")}`);
});

// Zeroes assembled while Postgres was unreachable are not the published result,
// they are the absence of one -- caching them anywhere would outlive the outage.
test("a payload built while the database is failing is not cacheable downstream", async () => {
  const controller = build({
    readWindow: async () => { recordDbError("census", "data transfer quota exceeded"); return []; },
  });

  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);

  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.equal(res.body.data.accounts, 0);
});

// Which season is current was a guess, so "current: true" is one too. It may
// stand in for a minute, not for six hours and not in anybody else's cache.
test("a result built on the last-resort season is held for a minute and not cached downstream", async (t) => {
  let at = 1_000_000;
  t.mock.method(Date, "now", () => at);
  let catalogIsDown = true;
  const controller = build({
    currentSeason: async () => { if (catalogIsDown) throw new Error("PUBG API error: 503"); return "division.bro.official.pc-2018-45"; },
    readCoverage: async () => coverage({ windows: 7, matches: 900 }),
  });

  const guessed = makeRes();
  await controller.getDistribution({ query: {} }, guessed);
  assert.equal(guessed.headers["Cache-Control"], "no-store");

  catalogIsDown = false;
  at += 61_000;
  const known = makeRes();
  await controller.getDistribution({ query: {} }, known);
  assert.equal(known.body.data.seasonId, "division.bro.official.pc-2018-45");
  assert.match(known.headers["Cache-Control"], /^public, max-age=/);
});

// PUBG can be away for days while Postgres is fine, and every build reads all the
// rows of the week: about a megabyte of Neon transfer.
test("while the season stays a guess the rows are read once in six hours, not every minute", async (t) => {
  let at = 1_000_000;
  t.mock.method(Date, "now", () => at);
  let reads = 0;
  let asked = 0;
  const controller = build({
    currentSeason: async () => { asked += 1; throw new Error("PUBG API error: 503"); },
    readCoverage: async () => coverage({ windows: 7, matches: 900 }),
    readWindow: async () => { reads += 1; return [{ matchId: 1, tier: "gold" }]; },
  });
  const visit = async () => {
    const res = makeRes();
    await controller.getDistribution({ query: {} }, res);
    return res;
  };

  const first = await visit();
  for (let minute = 1; minute <= 60; minute += 1) {
    at += 61_000;
    await visit();
    const later = await visit();
    assert.deepEqual(later.body, first.body);
    assert.equal(later.headers["Cache-Control"], "no-store");
  }
  assert.equal(reads, 1);
  assert.equal(asked, 61, "PUBG is asked once a minute, so that the guess ends with the outage");

  at += 5 * 3600_000;
  await visit();
  assert.equal(reads, 2);
});

test("a guess built without its rows is built again a minute later", async (t) => {
  let at = 1_000_000;
  t.mock.method(Date, "now", () => at);
  let databaseIsDown = true;
  const controller = build({
    currentSeason: async () => { throw new Error("PUBG API error: 503"); },
    readWindow: async () => {
      if (databaseIsDown) { recordDbError("census", "query timeout"); return []; }
      recordDbOk("census");
      return [{ matchId: 1, tier: "gold" }];
    },
  });

  assert.equal((await bodyOf(controller)).data.accounts, 0);
  databaseIsDown = false;
  at += 61_000;
  assert.equal((await bodyOf(controller)).data.accounts, 1);
});

// A failed coverage read reports no windows, which is also what a season on its
// first day reports. Only the second one may put the old season on the page.
test("a coverage read that failed does not bring back the season before", async () => {
  let askedForOlder = 0;
  const controller = build({
    currentSeason: async () => "division.bro.official.pc-2018-43",
    readCoverage: async () => { recordDbError("census", "query timeout"); return coverage(); },
    readLatestSeason: async () => { askedForOlder += 1; return "division.bro.official.pc-2018-42"; },
  });

  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);

  assert.equal(res.body.data.seasonId, "division.bro.official.pc-2018-43");
  assert.equal(askedForOlder, 0);
  assert.equal(res.headers["Cache-Control"], "no-store");
});

// The census tables answered; something else did not. Treating that as a census
// outage costs every visitor a fresh ~12k-row rebuild -- roughly a megabyte of
// Neon transfer a minute, which is the blowout the six-hour cache prevents.
test("a failure in an unrelated store does not make the census uncacheable", async () => {
  const controller = build({
    readWindow: async () => { recordDbError("rank-point-history", "connection terminated"); return []; },
  });

  const res = makeRes();
  await controller.getDistribution({ query: {} }, res);

  assert.match(res.headers["Cache-Control"], /^public, max-age=/);
});

test("a failed window read stays briefly cached despite a succeeding RP read, then recovers", async (t) => {
  const originalNow = Date.now;
  let at = 1_000_000;
  Date.now = () => at;
  __resetTierCensusStore();
  t.after(() => {
    Date.now = originalNow;
    __setPool(null);
    __resetTierCensusStore();
  });
  let reads = 0;
  __setPool({ query: async (sql) => {
    if (sql.includes("dense_rank()")) {
      reads += 1;
      if (reads === 1) throw new Error("query timeout");
      return { rows: windowRows().map((row) => ({ match_cluster: row.matchId, tier: row.tier })) };
    }
    if (sql.includes("COUNT(DISTINCT match_id)")) {
      return { rows: [{ windows: 7, matches: 30, accounts: 300, first_date: "2026-08-24", last_date: "2026-08-30" }] };
    }
    return { rows: [] };
  } });
  const controller = createCensusController({ currentSeason: async () => SEASON });
  const first = makeRes();
  await controller.getDistribution({ query: {} }, first);
  assert.equal(first.body.data.accounts, 0);
  assert.equal(first.headers["Cache-Control"], "no-store");

  at += 59_000;
  await controller.getDistribution({ query: {} }, makeRes());
  assert.equal(reads, 1, "a degraded response still protects the database for one minute");
  at += 2_000;
  const recovered = makeRes();
  await controller.getDistribution({ query: {} }, recovered);
  assert.equal(reads, 2);
  assert.equal(recovered.body.data.accounts, 300);
  assert.ok(recovered.body.data.tiers.some((row) => row.tier === "gold" && row.publishable));
  assert.match(recovered.headers["Cache-Control"], /^public, max-age=/);
  at += 60_000;
  await controller.getDistribution({ query: {} }, makeRes());
  assert.equal(reads, 2, "a recovered result uses the normal longer cache");
});

test("a finished run drops the cached result rather than waiting out its TTL", async () => {
  let reads = 0;
  const controller = build({
    readWindow: async () => { reads += 1; return []; },
    collect: async () => collected(),
  });

  await controller.getDistribution({ query: {} }, makeRes());
  assert.equal(reads, 1);

  await controller.runCensus(authed, makeRes());
  await controller.__idle();

  await controller.getDistribution({ query: {} }, makeRes());
  assert.equal(reads, 2, "new observations mean the published figure moved");
});

// The second daily run usually finds nothing to do, and a cold rebuild reads
// every row of the week.
test("a run that stored nothing leaves the published result cached", async () => {
  let reads = 0;
  const controller = build({
    readWindow: async () => { reads += 1; return []; },
    collect: async () => collected({ observations: [], stored: 0, skipped: true }),
  });

  await controller.getDistribution({ query: {} }, makeRes());
  await controller.runCensus(authed, makeRes());
  await controller.__idle();
  await controller.getDistribution({ query: {} }, makeRes());

  assert.equal(reads, 1);
});

// Batches land while the run goes, so a run that then broke has stored rows.
test("a run that failed half way drops the cached result", async () => {
  let reads = 0;
  const controller = build({
    readWindow: async () => { reads += 1; return []; },
    collect: async () => { throw new Error("boom"); },
  });

  await controller.getDistribution({ query: {} }, makeRes());
  await controller.runCensus(authed, makeRes());
  await controller.__idle();
  await controller.getDistribution({ query: {} }, makeRes());

  assert.equal(reads, 2);
});

// The clear races the build. A distribution already in flight when the run
// lands writes its entry AFTER the clear, so numbers assembled before the
// collection are cached as the published result for the full six-hour TTL --
// and the clear the run performed did nothing.
test("a distribution already in flight when a run lands is not cached over the new data", async () => {
  let reads = 0;
  let release = null;
  const held = new Promise((resolve) => { release = resolve; });
  const controller = build({
    readWindow: async () => {
      reads += 1;
      if (reads === 1) await held;
      return [];
    },
    collect: async () => collected(),
  });

  const inFlight = controller.getDistribution({ query: {} }, makeRes());
  await controller.runCensus(authed, makeRes());
  await controller.__idle();
  release();
  await inFlight;
  assert.equal(reads, 1);

  await controller.getDistribution({ query: {} }, makeRes());

  assert.equal(reads, 2, "the pre-collection payload was cached over the new data");
});

// --- the lobby mix ---

test("the distribution carries the lobby mix built from the same rows", async () => {
  const body = await distributionFor(windowRows());
  assert.ok(Array.isArray(body.data.lobbyMix));
  const gold = body.data.lobbyMix.find((r) => r.tier === "gold");
  assert.ok(gold, "expected a gold row from the fixture");
  assert.ok(gold.mix.length > 0);
});

// The tier bars are the point of this endpoint; the mix is an extra, exactly
// like rpPercentiles. An aggregator that throws must not take the page down.
test("a failing lobby mix leaves the tier shares intact", async () => {
  const body = await distributionFor(null);
  assert.equal(body.data.lobbyMix, null);
  assert.ok(Array.isArray(body.data.tiers));
});

// The two tables are two readings of one set of rows, so they must agree --
// but NOT exactly. Pooling every row counts each sampled player once per other
// player in their lobby, so the marginal is weighted by lobby size; it would
// equal the tier shares only if every lobby carried the same number of sampled
// players, and the DISTINCT ON dedupe guarantees they do not.
//
// TOLERANCE is a hand-typed literal on purpose. Deriving it from either side
// would make this guard move with the thing it guards, and it could then only
// ever pass -- the failure mode that turned a sitemap guard tautological here
// once already.
const TOLERANCE = 0.05;

test("the pooled mix tracks the published tier shares", async () => {
  const body = await distributionFor(windowRows());
  const pooled = new Map();
  let total = 0;
  for (const row of body.data.lobbyMix) {
    for (const cell of row.mix) {
      pooled.set(cell.tier, (pooled.get(cell.tier) ?? 0) + cell.count);
      total += cell.count;
    }
  }

  for (const tier of body.data.tiers) {
    const mine = (pooled.get(tier.tier) ?? 0) / total;
    assert.ok(
      Math.abs(mine - tier.share) < TOLERANCE,
      `${tier.tier}: mix says ${mine}, tier shares say ${tier.share}`,
    );
  }
});

// --- the per-tier benchmarks ---

const benchmarkRows120 = Array.from({ length: 120 }, (_, i) => ({
  matchId: i + 1, tier: "gold", damage: 200, kills: 1,
  timeSurvived: 900, winPlace: 8, rosterCount: 16,
}));

test("the payload carries the per-tier benchmarks", async () => {
  const controller = build({
    readWindow: async () => benchmarkRows120,
    readCoverage: async () => coverage({ matches: 120, accounts: 120, windows: 7, metricWindows: 7,
      firstDate: "2026-09-08", lastDate: "2026-09-14" }),
  });

  const body = await bodyOf(controller);
  const gold = body.data.benchmarks.find((row) => row.tier === "gold");
  assert.equal(gold.publishable, true);
  assert.equal(gold.metrics.damage.mean, 200);
});

// The census having collected for a week says nothing about whether any of
// those days carries a benchmark -- the columns only start filling on deploy
// day. One busy day is enough to pass every per-tier test and still be a
// measurement of the wrong thing.
test("a single day of the new columns publishes no benchmarks", async () => {
  const controller = build({
    readWindow: async () => benchmarkRows120,
    readCoverage: async () => coverage({ matches: 120, accounts: 120, windows: 7, metricWindows: 1,
      firstDate: "2026-09-08", lastDate: "2026-09-14" }),
  });

  const body = await bodyOf(controller);
  assert.equal(body.data.benchmarks, null);
  // And the rest of the payload is untouched.
  assert.ok(body.data.tiers.length > 0);
});

// A payload from a deploy that predates the field reports no count at all.
// That is "unknown", and unknown must not satisfy a floor.
test("a coverage read with no metric window count publishes no benchmarks", async () => {
  const controller = build({
    readWindow: async () => [{ matchId: 1, tier: "gold", damage: 200 }],
    // No metricWindows key at all -- the shape an older deploy answers with.
    readCoverage: async () => ({ matches: 1, accounts: 1, windows: 7,
      firstDate: "2026-09-08", lastDate: "2026-09-14" }),
  });
  assert.equal((await bodyOf(controller)).data.benchmarks, null);
});

// The benchmarks are an extra. A throw building them must not cost /ranks its
// tier bars -- the same posture the RP table and the lobby mix already take.
test("a benchmark failure leaves the tier shares standing", async () => {
  const controller = build({
    readWindow: async () => [{ matchId: 1, tier: "gold" }],
    readCoverage: async () => coverage({ matches: 1, accounts: 1, windows: 7, metricWindows: 7,
      firstDate: "2026-09-08", lastDate: "2026-09-14" }),
    benchmarks: () => { throw new Error("boom"); },
  });

  const body = await bodyOf(controller);
  assert.equal(body.data.benchmarks, null);
  assert.ok(body.data.tiers.length > 0);
});

// How many of the pooled windows actually carry the match-performance columns.
//
// Published because the alternative is waiting three days to find out. The
// columns are added by an ALTER that can fail on ownership against a live
// table, and when it does the store falls back to its narrow statements and
// says so in one log line nobody is watching -- the benchmarks simply never
// appear, which looks exactly like "not enough windows yet". This number
// separates the two from outside the process, the morning after a deploy.
test("the payload reports how many windows carry the benchmark columns", async () => {
  const controller = build({
    readCoverage: async () => coverage({ matches: 120, accounts: 9000, windows: 7, metricWindows: 2,
      firstDate: "2026-09-08", lastDate: "2026-09-14" }),
  });

  const body = await bodyOf(controller);
  assert.equal(body.data.metricWindows, 2);
  // Beside `windows`, and deliberately not the same number: `windows` counts
  // days collected, this counts days that can carry a benchmark.
  assert.equal(body.data.windows, 7);
});

// One day of 2026-12 was never collected, and nothing outside the database could
// tell: the reading counted six windows and named none of them.
test("the payload names the days missing from its window", async () => {
  const controller = build({
    readCoverage: async () => coverage({ windows: 6, firstDate: "2026-11-28", lastDate: "2026-12-04", missingDays: ["2026-12-01"] }),
  });
  assert.deepEqual((await bodyOf(controller)).data.missingDays, ["2026-12-01"]);
  assert.deepEqual((await bodyOf(build())).data.missingDays, []);
});

// Absence is unknown, and unknown reads as zero here rather than as undefined:
// a diagnostic that answers `undefined` cannot be told from a missing key.
test("a coverage read with no metric window count reports zero, not undefined", async () => {
  const controller = build({
    readCoverage: async () => ({ matches: 1, accounts: 1, windows: 7,
      firstDate: "2026-09-08", lastDate: "2026-09-14" }),
  });

  const body = await bodyOf(controller);
  assert.equal(body.data.metricWindows, 0);
});
