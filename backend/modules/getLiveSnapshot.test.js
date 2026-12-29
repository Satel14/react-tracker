// The live card carries two readings from two unrelated hosts: Steam's
// concurrent-player count and PUBG's season. They were fetched with Promise.all,
// which rejects as soon as either does, so a 429 on one blanked the other.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { seasonCatalogCache } = require("./playerRank/state");

const MODULE = require.resolve("./getLiveSnapshot");
const MIN = 60 * 1000;

const realFetch = global.fetch;
const realNow = Date.now;
const realEnv = { ...process.env };

// The module keeps its last readings, so each test needs its own copy of it.
const freshModule = () => {
  delete require.cache[MODULE];
  return require("./getLiveSnapshot");
};

const steamAnswer = (count) => ({
  ok: true,
  status: 200,
  json: async () => ({ response: { player_count: count } }),
});

beforeEach(() => {
  seasonCatalogCache.clear();
  delete process.env.PUBG_SEASON_END_AT;
  delete process.env.PUBG_SEASON_END_DATE;
});

afterEach(() => {
  global.fetch = realFetch;
  Date.now = realNow;
  process.env = { ...realEnv };
  delete require.cache[MODULE];
});

test("a Steam outage does not take the season countdown down with it", async () => {
  global.fetch = async () => { throw new TypeError("fetch failed"); };
  const { getLiveSnapshot } = freshModule();

  const snapshot = await getLiveSnapshot();

  assert.equal(snapshot.playersOnline.value, null, "the reading that failed says so");
  assert.ok(snapshot.season, "the reading that did not fail is still served");
  assert.ok(snapshot.updatedAt);
});

test("a player count still lands when the season lookup is the one that fails", async () => {
  global.fetch = async (url) => {
    if (String(url).includes("api.pubg.com")) throw new Error("PUBG API error: 429");
    return steamAnswer(412345);
  };
  const { getLiveSnapshot } = freshModule();

  const snapshot = await getLiveSnapshot();

  assert.equal(snapshot.playersOnline.value, 412345);
  assert.equal(snapshot.season.id, null);
});

// Documented in CLAUDE.md as "optional override for the live-snapshot
// countdown", but it sat last in the fallback chain behind both the API and the
// committed JSON, so it could never override anything.
test("PUBG_SEASON_END_AT overrides the dates it is documented to override", async () => {
  process.env.PUBG_SEASON_END_AT = "2027-01-15T00:00:00.000Z";
  global.fetch = async () => steamAnswer(1);
  const { getLiveSnapshot } = freshModule();

  const snapshot = await getLiveSnapshot();

  assert.equal(snapshot.season.endDate, "2027-01-15T00:00:00.000Z");
  assert.equal(snapshot.season.countdownSource, "env");
  assert.equal(snapshot.season.isEstimated, false);
});

// The case the override exists for: PUBG is already answering with a date, and
// it is the wrong one. Sitting last in the chain, the env var could only ever
// apply when there was nothing to override.
test("the override beats a date PUBG itself is serving", async () => {
  process.env.PUBG_SEASON_END_AT = "2027-01-15T00:00:00.000Z";
  global.fetch = async (url) => {
    if (!String(url).includes("api.pubg.com")) return steamAnswer(1);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: [{
          id: "division.bro.official.pc-2018-43",
          attributes: { isCurrentSeason: true, endDate: "2026-12-01T00:00:00.000Z" },
        }],
      }),
    };
  };
  const { getLiveSnapshot } = freshModule();

  const snapshot = await getLiveSnapshot();

  assert.equal(snapshot.season.endDate, "2027-01-15T00:00:00.000Z");
  assert.equal(snapshot.season.countdownSource, "env");
});

test("PUBG_SEASON_END_DATE is honoured the same way", async () => {
  process.env.PUBG_SEASON_END_DATE = "2027-02-20T00:00:00.000Z";
  global.fetch = async () => steamAnswer(1);
  const { getLiveSnapshot } = freshModule();

  const snapshot = await getLiveSnapshot();

  assert.equal(snapshot.season.endDate, "2027-02-20T00:00:00.000Z");
  assert.equal(snapshot.season.countdownSource, "env");
});

test("an unparseable override is ignored rather than blanking the countdown", async () => {
  process.env.PUBG_SEASON_END_AT = "next tuesday";
  global.fetch = async () => steamAnswer(1);
  const { getLiveSnapshot } = freshModule();

  const snapshot = await getLiveSnapshot();

  assert.notEqual(snapshot.season.countdownSource, "env");
});

const seasonsAnswer = (number) => ({
  ok: true,
  status: 200,
  json: async () => ({
    data: [{ id: `division.bro.official.pc-2018-${number}`, attributes: { isCurrentSeason: true, isOffseason: false } }],
  }),
});

// Both hosts under one stub, with a clock that only the test moves.
const world = () => {
  const start = realNow();
  const w = { at: start, asked: { steam: 0, seasons: 0 }, steam: () => steamAnswer(412345), seasons: () => seasonsAnswer(44) };
  Date.now = () => w.at;
  w.minutes = (count) => { w.at = start + count * MIN; };
  global.fetch = async (url, options) => {
    const source = String(url).includes("api.pubg.com") ? "seasons" : "steam";
    w.asked[source] += 1;
    return w[source](options);
  };
  return w;
};
const down = () => { throw new TypeError("fetch failed"); };

test("a failed answer keeps the last good player count for a quarter of an hour", async () => {
  const w = world();
  const { getLiveSnapshot } = freshModule();
  await getLiveSnapshot();

  w.steam = down;
  w.minutes(2);
  const soon = await getLiveSnapshot();
  assert.equal(soon.playersOnline.value, 412345);
  assert.equal(soon.season.number, 44, "the other reading is not affected");

  w.minutes(14);
  assert.equal((await getLiveSnapshot()).playersOnline.value, 412345);
  w.minutes(16);
  assert.equal((await getLiveSnapshot()).playersOnline.value, null, "too old to pass for the present");

  w.steam = () => steamAnswer(400000);
  w.minutes(18);
  assert.equal((await getLiveSnapshot()).playersOnline.value, 400000);
});

test("the season and its countdown survive a season list that cannot be had", async () => {
  const w = world();
  const { getLiveSnapshot } = freshModule();
  const { season } = await getLiveSnapshot();
  assert.equal(season.label, "Season #44");
  assert.ok(season.endDate, "sanity: season-dates.json knows this season");

  seasonCatalogCache.clear();
  w.seasons = down;
  w.steam = () => steamAnswer(1);
  w.minutes(5);
  const later = await getLiveSnapshot();
  assert.equal(later.season.id, season.id);
  assert.equal(later.season.endDate, season.endDate);
  assert.equal(later.playersOnline.value, 1);
});

// PUBG asks for the season list to be read rarely, and it counts every read.
test("an open home page asks Steam once a minute and PUBG once an hour", async () => {
  const w = world();
  const { getLiveSnapshot } = freshModule();
  for (let second = 0; second < 30 * 60; second += 20) {
    w.at += 20 * 1000;
    await getLiveSnapshot();
  }
  assert.equal(w.asked.seasons, 1);
  assert.equal(w.asked.steam, 30);
});

test("a silent Steam does not hold the card", async (t) => {
  const limits = [];
  const realTimeout = AbortSignal.timeout;
  t.after(() => { AbortSignal.timeout = realTimeout; });
  AbortSignal.timeout = (ms) => {
    limits.push(ms);
    return realTimeout.call(AbortSignal, 5);
  };
  const w = world();
  w.steam = ({ signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  });
  const { getLiveSnapshot } = freshModule();
  const snapshot = await getLiveSnapshot();
  assert.equal(snapshot.playersOnline.value, null);
  assert.equal(snapshot.season.number, 44);
  assert.ok(limits.includes(8000), `limits used: ${limits}`);
});
