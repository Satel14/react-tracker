// What the home page shows while Postgres cannot be asked. On 2026-09-10 the
// monthly transfer allowance ran out, and the list was empty for days.
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const recentSearches = require("./index");
const { getDbHealth, isDbFailing, recordDbError, __resetDbHealth } = require("../db/health");

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-09-21T12:00:00Z");

const row = (name, searchedAt) => ({ id: `steam:${name}`, game_id: name, platform: "steam", nickname: name, searched_at: String(searchedAt) });
const names = async () => (await recentSearches.getRecentSearches(10)).map((item) => item.gameId);
const settle = () => new Promise((resolve) => setImmediate(resolve));

// One pool whose mood can change while it is in use.
const createPool = (rows = []) => {
  const pool = {
    rows,
    mode: "up",
    asked: 0,
    query: async (text) => {
      pool.asked += 1;
      if (pool.mode === "down") throw new Error("Your project has exceeded the data transfer quota.");
      if (pool.mode === "silent") return new Promise(() => {});
      return { rows: /^\s*SELECT/i.test(text) ? pool.rows : [] };
    },
  };
  recentSearches.__setRecentSearchesPool(pool);
  return pool;
};

beforeEach(() => {
  __resetDbHealth();
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "recent-")), "last-searcheds.json");
  fs.writeFileSync(file, JSON.stringify([{ gameId: "FromAFile", platform: "steam", searchedAt: NOW }]));
  recentSearches.__setRecentSearchesFile(file);
});

afterEach(() => {
  recentSearches.__setRecentSearchesPool(null);
  recentSearches.__setRecentSearchesFile(null);
  __resetDbHealth();
});

test("the last good list stays for as long as the outage lasts", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const pool = createPool([row("Neo", NOW), row("Trinity", NOW - 1)]);
  assert.deepEqual(await names(), ["Neo", "Trinity"]);

  pool.mode = "down";
  for (const wait of [31 * 1000, 7 * HOUR, 3 * DAY]) {
    t.mock.timers.tick(wait);
    assert.deepEqual(await names(), ["Neo", "Trinity"]);
    await settle();
    assert.deepEqual(await names(), ["Neo", "Trinity"], "and the failed read did not replace it");
  }
  assert.equal(isDbFailing("recent-searches"), true, "/healthz still says what is wrong");
});

test("searches made during the outage are listed too", async () => {
  const pool = createPool([row("Neo", NOW - DAY)]);
  await names();
  pool.mode = "down";

  await recentSearches.addRecentSearch({ gameId: "Morpheus", platform: "steam" });
  assert.deepEqual(await names(), ["Morpheus", "Neo"]);
});

test("a database that is down from the start is asked again after a minute", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const pool = createPool([row("Neo", NOW - HOUR)]);
  pool.mode = "down";
  assert.deepEqual(await names(), [], "nothing is made up, not even from a leftover file");
  await recentSearches.addRecentSearch({ gameId: "Morpheus", platform: "steam" });

  const asked = pool.asked;
  t.mock.timers.tick(30 * 1000);
  assert.deepEqual(await names(), ["Morpheus"]);
  assert.equal(pool.asked, asked, "not on every visit");

  pool.mode = "up";
  t.mock.timers.tick(MINUTE);
  await names();
  await settle();
  assert.deepEqual(await names(), ["Morpheus", "Neo"]);
  assert.equal(getDbHealth().status, "ok");
});

test("one failed write does not keep the alarm on for hours", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const pool = createPool([row("Neo", NOW - HOUR)]);
  await names();
  pool.mode = "down";
  await recentSearches.addRecentSearch({ gameId: "Morpheus", platform: "steam" });
  pool.mode = "up";

  const asked = pool.asked;
  await names();
  assert.equal(pool.asked, asked, "not asked on every visit");
  assert.equal(getDbHealth().status, "failing");

  t.mock.timers.tick(MINUTE);
  await names();
  await settle();
  assert.equal(getDbHealth().status, "ok");
  assert.deepEqual(await names(), ["Morpheus", "Neo"]);

  t.mock.timers.tick(5 * HOUR);
  await names();
  assert.equal(pool.asked, asked + 1, "and then it is left alone again");
});

test("a database that never answers holds up nobody who can be shown a list", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const pool = createPool([row("Neo", NOW)]);
  await names();
  pool.mode = "silent";
  t.mock.timers.tick(7 * HOUR);

  recentSearches.addRecentSearch({ gameId: "Morpheus", platform: "steam" });
  assert.deepEqual(await names(), ["Morpheus", "Neo"]);
  assert.deepEqual(await names(), ["Morpheus", "Neo"]);
});

test("an empty table is an answer, not an outage", async () => {
  recordDbError("rank-point-history", "connection terminated unexpectedly");
  const pool = createPool([]);

  assert.deepEqual(await names(), []);
  assert.deepEqual(await names(), []);
  assert.equal(pool.asked, 2, "the table was created and read once");
  assert.equal(isDbFailing("recent-searches"), false);
});
