const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const {
  addRecentSearch,
  getRecentSearches,
  flushRecentSearches,
  __setRecentSearchesFile,
  __setRecentSearchesPool,
} = require("./index");
const { buildFallbackAvatarDataUri } = require("../playerRank/avatar");

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NOW = Date.parse("2026-09-21T12:00:00Z");
const RAW_ID = `account.${"a".repeat(32)}`;

let tmpFile;
let savedDatabaseUrl;

beforeEach(() => {
  savedDatabaseUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  tmpFile = path.join(
    os.tmpdir(),
    `recent-index-${process.pid}-${Math.random().toString(36).slice(2)}.json`
  );
  __setRecentSearchesFile(tmpFile);
});

afterEach(async () => {
  if (savedDatabaseUrl !== undefined) {
    process.env.DATABASE_URL = savedDatabaseUrl;
  }
  __setRecentSearchesPool(null);
  __setRecentSearchesFile(null);
  await fs.rm(tmpFile, { force: true });
});

const row = (name, searchedAt, extra = {}) => ({
  id: `steam:${name}`,
  game_id: name,
  platform: "steam",
  nickname: name,
  avatar: null,
  rank_icon_url: null,
  rank_label: null,
  rating: null,
  searched_at: String(searchedAt), // pg returns BIGINT as a string
  ...extra,
});

const KINDS = { SELECT: "selects", INSERT: "upserts", DELETE: "trims" };

// A pool in front of one table: it keeps what is written and answers a SELECT
// with what was there when it was asked. `before` can hold or fail a statement.
function createTable(rows = []) {
  const table = { rows: [...rows], selects: 0, upserts: 0, trims: 0, before: async () => {} };
  const newest = (limit) =>
    [...table.rows].sort((a, b) => Number(b.searched_at) - Number(a.searched_at)).slice(0, limit);

  table.query = async (text, params) => {
    const kind = KINDS[text.trim().split(/\s/)[0]];
    if (kind) table[kind] += 1;
    const answer = kind === "selects" ? newest(params[0]) : [];
    await table.before(kind);
    if (kind === "trims") table.rows = newest(params[0]);
    if (kind === "upserts") {
      const [id, game_id, platform, nickname, avatar, rank_icon_url, rank_label, rating, searched_at] = params;
      table.rows = table.rows.filter((r) => r.id !== id);
      table.rows.push({ id, game_id, platform, nickname, avatar, rank_icon_url, rank_label, rating, searched_at });
    }
    return { rows: answer };
  };
  __setRecentSearchesPool(table);
  return table;
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const hold = (table, kind) => {
  const gate = deferred();
  table.before = async (asked) => { if (asked === kind) await gate.promise; };
  return gate.resolve;
};
const refuse = (table, kind) => {
  table.before = async (asked) => { if (asked === kind) throw new Error("connection terminated"); };
};

const names = (list) => list.map((item) => item.gameId);
const search = (name, extra = {}) => addRecentSearch({ gameId: name, platform: "steam", nickname: name, ...extra });

test("with a database the file is not touched", async () => {
  const table = createTable();
  await search("Neo");

  assert.deepEqual(names(await getRecentSearches(10)), ["Neo"]);
  assert.equal(table.rows[0].id, "steam:Neo");
  await assert.rejects(fs.access(tmpFile), "file store must not be touched on the pg path");
});

test("without a database the list is kept in the file", async () => {
  await search("Trinity");

  const parsed = JSON.parse(await fs.readFile(tmpFile, "utf8"));
  assert.equal(parsed[0].id, "steam:Trinity");
  assert.deepEqual(names(await getRecentSearches(10)), ["Trinity"]);

  __setRecentSearchesFile(tmpFile); // as after a restart
  assert.deepEqual(names(await getRecentSearches(10)), ["Trinity"]);
});

test("a search costs one upsert and one trim, and the home page after it nothing", async () => {
  const table = createTable([row("Neo", NOW)]);
  await getRecentSearches(10);

  await search("Trinity");

  assert.deepEqual(names(await getRecentSearches(10)), ["Trinity", "Neo"]);
  assert.deepEqual([table.selects, table.upserts, table.trims], [1, 1, 1]);
});

test("both list lengths come from one read", async () => {
  const table = createTable(Array.from({ length: 20 }, (_, i) => row(`P${i}`, NOW - i)));

  const [ten, twenty, byDefault] = await Promise.all([getRecentSearches(10), getRecentSearches(20), getRecentSearches()]);

  assert.equal(ten.length, 10);
  assert.equal(twenty.length, 20);
  assert.deepEqual(names(byDefault), names(ten));
  assert.deepEqual(names(twenty).slice(0, 2), ["P0", "P1"]);
  assert.equal(table.selects, 1);
});

test("the list never grows past twenty, here and in the table", async () => {
  const table = createTable();
  for (let i = 0; i < 25; i += 1) await search(`P${i}`);

  assert.equal((await getRecentSearches(50)).length, 20);
  assert.equal(table.rows.length, 20);
});

test("the same player again within ten minutes moves up without being written", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const table = createTable();
  const seen = { rankLabel: "Gold 2", rating: 2300 };
  await search("Neo", seen);
  t.mock.timers.tick(MINUTE);
  await search("Trinity");
  t.mock.timers.tick(8 * MINUTE);
  await search("Neo", seen);

  assert.deepEqual(names(await getRecentSearches(10)), ["Neo", "Trinity"]);
  assert.deepEqual([table.upserts, table.trims], [2, 2], "Neo once and Trinity once");

  t.mock.timers.tick(MINUTE);
  await search("Neo", seen);
  assert.equal(table.upserts, 3, "ten minutes after the last write it is written again");
});

test("a change a visitor could see is written at once", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const table = createTable();
  let seen = { nickname: "Neo", avatar: "https://a.example/1.jpg", rankIconUrl: "/gold-2.webp", rankLabel: "Gold 2", rating: 2300 };
  await search("Neo", seen);

  const changes = { nickname: "NEO", avatar: "https://a.example/2.jpg", rankIconUrl: "/gold-1.webp", rankLabel: "Gold 1", rating: 2301 };
  for (const [index, [key, value]] of Object.entries(changes).entries()) {
    t.mock.timers.tick(1000);
    seen = { ...seen, [key]: value };
    await search("Neo", seen);
    assert.equal(table.upserts, index + 2, `a new ${key} was not written`);
  }
  assert.equal(table.rows[0].rank_label, "Gold 1");
});

test("a player who fell off the list is written again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const table = createTable();
  await search("Neo");
  for (let i = 0; i < 20; i += 1) {
    t.mock.timers.tick(1000);
    await search(`P${i}`);
  }
  assert.ok(!table.rows.some((r) => r.id === "steam:Neo"));

  t.mock.timers.tick(1000);
  await search("Neo");
  assert.ok(table.rows.some((r) => r.id === "steam:Neo"));
});

test("after a restart the ten minutes still count from the last write", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const seen = { avatar: buildFallbackAvatarDataUri("Neo"), rankLabel: "Gold 2" };
  const table = createTable([row("Neo", NOW - 5 * MINUTE, { rank_label: "Gold 2" })]);
  await getRecentSearches(10);

  await search("Neo", seen);
  assert.equal(table.upserts, 0);

  t.mock.timers.tick(5 * MINUTE);
  await search("Neo", seen);
  assert.equal(table.upserts, 1);
});

test("a failed write is made up for by the next search of that player", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const table = createTable();
  refuse(table, "upserts");
  await search("Neo");
  assert.deepEqual(table.rows, []);

  table.before = async () => {};
  t.mock.timers.tick(MINUTE);
  await search("Neo");
  assert.deepEqual(table.rows.map((r) => r.id), ["steam:Neo"]);
});

test("a search made while the first read is running is not lost", async () => {
  const table = createTable([row("Neo", NOW)]);
  const release = hold(table, "selects");
  const early = getRecentSearches(10);
  await settle();

  await search("Trinity");
  release();

  assert.deepEqual(names(await early), ["Trinity", "Neo"]);
  assert.deepEqual(names(await getRecentSearches(10)), ["Trinity", "Neo"]);
  assert.equal(table.selects, 1);
});

test("the table is read again only hours later, and nobody waits for that", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const table = createTable([row("Neo", NOW)]);
  await getRecentSearches(10);
  // From the instance this one replaced, which was still answering for a while.
  table.rows.push(row("Late", NOW + 1000));

  t.mock.timers.tick(3 * HOUR);
  await search("Trinity");
  await getRecentSearches(10);
  assert.equal(table.selects, 1);

  t.mock.timers.tick(4 * HOUR);
  const release = hold(table, "selects");
  assert.deepEqual(names(await getRecentSearches(10)), ["Trinity", "Neo"]);
  assert.equal(table.selects, 2);
  release();
  await settle();
  assert.deepEqual(names(await getRecentSearches(10)), ["Trinity", "Late", "Neo"]);
  assert.equal(table.selects, 2);
});

test("an older row in the table does not undo a newer search", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const table = createTable([row("Neo", NOW - HOUR, { rank_label: "Gold 2" })]);
  await getRecentSearches(10);
  refuse(table, "upserts");
  await search("Neo", { rankLabel: "Gold 1" });

  t.mock.timers.tick(7 * HOUR);
  await getRecentSearches(10);
  await settle();
  const list = await getRecentSearches(10);
  assert.equal(table.selects, 2);
  assert.deepEqual(list.map((item) => item.rankLabel), ["Gold 1"]);
});

test("rows that no link could open are dropped when the table is read", async () => {
  createTable([
    row("Neo", NOW),
    row("Neo", NOW + 1, { id: "stadia,stadia:Neo", platform: "stadia,stadia" }),
    row("Neo", NOW + 2, { id: "nintendo:Neo", platform: "nintendo" }),
    row(RAW_ID, NOW + 3),
    row("Trinity", NOW + 4, { id: "xbox:Trinity", platform: "xbox" }),
  ]);

  assert.deepEqual((await getRecentSearches(10)).map((item) => item.id), ["xbox:Trinity", "steam:Neo"]);
});

test("a raw account id is never listed as a player", async () => {
  const table = createTable();
  await search(RAW_ID);
  await search("Neo", { nickname: RAW_ID });

  const list = await getRecentSearches(10);
  assert.deepEqual(list.map((item) => [item.gameId, item.nickname]), [["Neo", "Neo"]]);
  assert.equal(table.upserts, 1);
});

test("a generated picture is not stored, and is back after a restart", async () => {
  const generated = buildFallbackAvatarDataUri("Neo");
  const table = createTable();
  await search("Neo", { avatar: generated });
  await search("Trinity", { avatar: "https://avatars.example/t.jpg" });
  const stored = Object.fromEntries(table.rows.map((r) => [r.game_id, r.avatar]));
  assert.deepEqual(stored, { Neo: null, Trinity: "https://avatars.example/t.jpg" });

  __setRecentSearchesPool(table); // as after a restart
  const shown = Object.fromEntries((await getRecentSearches(10)).map((item) => [item.gameId, item.avatar]));
  assert.deepEqual(shown, { Neo: generated, Trinity: "https://avatars.example/t.jpg" });
});

test("flush waits for a write nobody else is waiting for", async () => {
  const table = createTable();
  const release = hold(table, "upserts");
  search("Neo");
  await settle();

  let flushed = false;
  const flushing = flushRecentSearches().then(() => { flushed = true; });
  await settle();
  assert.equal(flushed, false);

  release();
  await flushing;
  assert.equal(table.trims, 1);
});
