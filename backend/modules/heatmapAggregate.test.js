const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { aggregateKey, addMatchPoints, getAggregate } = require("./heatmapAggregate");

const tmp = path.join(os.tmpdir(), `heatmap-test-${process.pid}.json`);
const remove = () => { if (fs.existsSync(tmp)) fs.rmSync(tmp); };
beforeEach(remove);
afterEach(remove);

const keyFor = (who, rawMapName = "Baltic_Main") => aggregateKey({ shard: "steam", accountId: who, rawMapName });
const key = keyFor("account.1");
const drop = (x) => ({ drop: [{ x, y: x }], kill: [], death: [] });
const add = (matches, limits = {}) => addMatchPoints({ matches, filePath: tmp, ...limits });
const read = (k = key) => getAggregate({ key: k, filePath: tmp });
const stored = () => Object.keys(JSON.parse(fs.readFileSync(tmp, "utf8")));

test("aggregateKey is stable and shard/map specific", () => {
  assert.equal(key, keyFor("account.1"));
  assert.notEqual(key, keyFor("account.1", "Desert_Main"));
});

test("addMatchPoints is idempotent by matchId", async () => {
  const points = { drop: [{ x: 1, y: 2 }], kill: [{ x: 3, y: 4 }], death: [] };
  await add([{ key, matchId: "m1", points }]);
  await add([{ key, matchId: "m1", points }]);
  const agg = await read();
  assert.equal(agg.matchesCount, 1);
  assert.deepEqual(agg.layers, points);
});

test("addMatchPoints merges multiple matches and caps count", async () => {
  await add(Array.from({ length: 65 }, (_, i) => ({ key, matchId: `m${i}`, points: drop(i) })), { maxMatches: 60 });
  const agg = await read();
  assert.equal(agg.matchesCount, 60);
  assert.deepEqual(agg.layers.drop.map((p) => p.x), Array.from({ length: 60 }, (_, i) => i + 5), "the oldest went");
});

test("a match with nothing to show, or already known, does not touch the file", async () => {
  await add([{ key, matchId: "m1", points: { drop: [], kill: [], death: [] } }, { key, matchId: "m2", points: null }]);
  assert.equal(fs.existsSync(tmp), false);

  await add([{ key, matchId: "m1", points: drop(1) }]);
  fs.utimesSync(tmp, 1000, 1000);
  await add([{ key, matchId: "m1", points: drop(1) }]);
  assert.equal(fs.statSync(tmp).mtimeMs, 1000 * 1000);
});

test("the matches of one request are one write", async (t) => {
  const write = t.mock.method(require("fs/promises"), "writeFile");
  await add(["m1", "m2", "m3"].map((matchId) => ({ key, matchId, points: drop(1) })));
  assert.equal(write.mock.callCount(), 1);
});

test("the number of players is capped, and whoever nobody adds to goes first", async () => {
  const limits = { maxEntries: 3 };
  for (const who of ["a", "b", "c"]) await add([{ key: keyFor(who), matchId: "m1", points: drop(1) }], limits);
  await add([{ key: keyFor("a"), matchId: "m2", points: drop(2) }], limits);
  await add([{ key: keyFor("d"), matchId: "m1", points: drop(1) }], limits);
  assert.deepEqual(stored(), [keyFor("c"), keyFor("a"), keyFor("d")]);
  assert.equal((await read(keyFor("a"))).matchesCount, 2);
  assert.equal((await read(keyFor("b"))).matchesCount, 0);
});

test("getAggregate observes a not-yet-awaited write (queue ordering)", async () => {
  add([{ key, matchId: "mr", points: drop(1) }]); // intentionally NOT awaited
  const agg = await read();
  assert.equal(agg.matchesCount, 1);
  assert.equal(agg.layers.drop.length, 1);
});

test("a damaged file reads as empty", async () => {
  fs.writeFileSync(tmp, "{\"x\":");
  assert.deepEqual(await read(), { layers: { drop: [], kill: [], death: [] }, matchesCount: 0 });
  fs.writeFileSync(tmp, JSON.stringify({ [key]: { matches: [null, { matchId: "m1", drop: [{ x: 1, y: 1 }] }] } }));
  assert.deepEqual(await read(), { layers: { drop: [{ x: 1, y: 1 }], kill: [], death: [] }, matchesCount: 1 });
});
