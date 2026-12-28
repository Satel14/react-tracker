const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const pubgTelemetry = require("./pubgTelemetry");
const { failureCode } = require("./failure");

const matchJson = {
  data: { attributes: {}, relationships: { assets: { data: [{ id: "a1" }] } } },
  included: [{ type: "asset", id: "a1", attributes: { URL: "https://telemetry.example/t.json" } }],
};

let running;
let mostAtOnce;
let started;
let cachedWhenLoading;
let release;
let failNext;

pubgTelemetry.fetchPubgJson = async (url) => {
  started.push(url.split("/").at(-1));
  running += 1;
  mostAtOnce = Math.max(mostAtOnce, running);
  cachedWhenLoading = __matchCacheStats().keys;
  return matchJson;
};
pubgTelemetry.fetchTelemetryJson = async () => {
  try {
    await new Promise((resolve) => release.push(resolve));
    if (failNext) {
      failNext = false;
      throw new Error("telemetry failed");
    }
    return { telemetry: [], bytes: 1024 };
  } finally {
    running -= 1;
  }
};

delete require.cache[require.resolve("./matchLoader")];
const { loadMatchBundle, __clearMatchCache, __setMatchCacheClock, __matchCacheStats } = require("./matchLoader");

const { ttlMs, maxWaiting } = __matchCacheStats();
const load = (matchId) => loadMatchBundle({ shard: "steam", matchId });
const settle = () => new Promise((resolve) => setImmediate(resolve));
const finishOne = async () => {
  release.shift()();
  await settle();
};

beforeEach(() => {
  __clearMatchCache();
  __setMatchCacheClock(null);
  running = 0;
  mostAtOnce = 0;
  started = [];
  release = [];
  failNext = false;
});

test("different matches are loaded one after another, in the order they were asked for", async () => {
  const all = Promise.all(["m1", "m2", "m3"].map(load));
  await settle();
  assert.deepEqual(started, ["m1"]);
  await finishOne();
  assert.deepEqual(started, ["m1", "m2"]);
  await finishOne();
  await finishOne();
  await all;
  assert.equal(mostAtOnce, 1);
});

test("the same match asked for twice takes one place in the line", async () => {
  const pair = Promise.all([load("m1"), load("m1")]);
  await settle();
  await finishOne();
  const [a, b] = await pair;
  assert.equal(a, b);
  assert.deepEqual(started, ["m1"]);
});

test("a full line turns the next match away at once, and only until it moves", async () => {
  const accepted = Array.from({ length: maxWaiting + 1 }, (_, i) => load(`m${i}`));
  await assert.rejects(load("late"), (e) => failureCode(e) === "busy" && /try again/i.test(e.message));

  await settle();
  await finishOne();
  const retried = load("late");
  while (release.length) await finishOne();
  await Promise.all([...accepted, retried]);
  assert.equal(mostAtOnce, 1);
});

test("a failed load gives its place to the next one", async () => {
  failNext = true;
  const failed = assert.rejects(load("bad"), /telemetry failed/);
  const second = load("good");
  await settle();
  await finishOne();
  await failed;
  await finishOne();
  await second;
  assert.deepEqual(started, ["bad", "good"]);
});

test("an expired match is gone before the next one is read into memory", async () => {
  let clock = 1000;
  __setMatchCacheClock(() => clock);
  const first = load("old");
  await settle();
  await finishOne();
  await first;

  clock += ttlMs;
  const second = load("new");
  await settle();
  assert.deepEqual(cachedWhenLoading, []);
  await finishOne();
  await second;
});
