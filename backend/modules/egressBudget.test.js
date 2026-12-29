const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { LIMITS, createEgressBudget, isHeavyPath } = require("./egressBudget");

const KB = 1024;

const start = async (t, options) => {
  const budget = createEgressBudget(options);
  const app = express();
  const body = "x".repeat(10 * KB);
  app.use(budget.limit);
  app.get(["/player/rank", "/match/m1/replay", "/api/match/m1/replay", "/player/steam/x/card.png"], (_req, res) => res.send(body));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => new Promise((done) => { server.closeAllConnections(); server.close(done); }));
  const get = async (path, visitor, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers: { ...(visitor && { "cf-connecting-ip": visitor }), ...headers } });
    get.last = { cache: res.headers.get("cache-control"), names: [...res.headers.keys()].sort(), text: await res.text() };
    await new Promise((resolve) => setImmediate(resolve));
    return res.status;
  };
  return { budget, get };
};

test("a visitor who has downloaded a day's worth is refused, the next one is not", async (t) => {
  const { get } = await start(t, { perVisitor: 25 * KB });
  const answers = [];
  for (let i = 0; i < 4; i += 1) answers.push(await get("/player/rank", "203.0.113.1"));
  assert.deepEqual(answers, [200, 200, 200, 503]);
  assert.equal(await get("/player/rank", "203.0.113.2"), 200);
});

// "Busy" is over in a minute and this is not, so the pages must tell them apart.
test("a refusal names the daily limit and is not kept by anything on the way", async (t) => {
  const { get } = await start(t, { perVisitor: 5 * KB });
  await get("/player/rank", "203.0.113.1");
  assert.equal(await get("/player/rank", "203.0.113.1"), 503);
  assert.equal(JSON.parse(get.last.text).code, "daily_limit");
  assert.equal(get.last.cache, "no-store");
});

test("a crowd cannot use up the heavy routes' share and take the pages with it", async (t) => {
  const { get } = await start(t, { heavyTotal: 25 * KB });
  for (let i = 1; i <= 3; i += 1) assert.equal(await get("/match/m1/replay", `203.0.113.${i}`), 200);
  assert.equal(await get("/match/m1/replay", "203.0.113.9"), 503);
  assert.equal(await get("/player/rank", "203.0.113.9"), 200);
});

test("the count is what really left, on one reused connection too, and starts over after a day", async (t) => {
  const { budget, get } = await start(t, { perVisitor: 3 * 1024 * KB, heavyTotal: 1024 * KB });
  for (let i = 0; i < 110; i += 1) assert.equal(await get("/match/m1/replay", "203.0.113.1"), i < 101 ? 200 : 503, `request ${i}`);
  assert.ok(budget.report().heavyKb >= 1024 && budget.report().heavyKb < 1100);
  assert.equal(budget.report().totalKb, budget.report().heavyKb);

  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  Date.now = () => realNow() + 24 * 60 * 60 * 1000;
  assert.equal(budget.report().heavyKb, 0);
  assert.equal(await get("/match/m1/replay", "203.0.113.1"), 200);
});

test("one visitor's files stop at a share of their own, and the others keep theirs", async (t) => {
  const { get } = await start(t, { heavyPerVisitor: 25 * KB, heavyTotal: 200 * KB });
  const answers = [];
  for (let i = 0; i < 4; i += 1) answers.push(await get("/match/m1/replay", "203.0.113.1"));
  assert.deepEqual(answers, [200, 200, 200, 503]);
  assert.equal(await get("/api/match/m1/replay", "203.0.113.1"), 503, "with the prefix of the real address too");
  assert.equal(await get("/player/rank", "203.0.113.1"), 200, "pages still open");
  assert.equal(await get("/match/m1/replay", "203.0.113.2"), 200);
});

// A card in somebody's forum signature is loaded by everyone who reads there.
test("cards on other sites have an allowance of their own", async (t) => {
  const { budget, get } = await start(t, { embeddedTotal: 25 * KB });
  const elsewhere = { "sec-fetch-site": "cross-site", "sec-fetch-dest": "image" };
  for (let i = 1; i <= 3; i += 1) assert.equal(await get("/player/steam/x/card.png", `203.0.113.${i}`, elsewhere), 200);
  assert.equal(await get("/player/steam/x/card.png", "203.0.113.9", elsewhere), 503);
  assert.equal(await get("/player/steam/x/card.png", "203.0.113.9"), 200, "the site itself still shows cards");
  assert.equal(await get("/match/m1/replay", "203.0.113.9"), 200);
  assert.ok(budget.report().embeddedKb >= 30 && budget.report().heavyKb < 30);
});

test("a visitor starts over the next day", async (t) => {
  const { get } = await start(t, { perVisitor: 15 * KB, heavyPerVisitor: 15 * KB });
  for (let i = 0; i < 2; i += 1) await get("/match/m1/replay", "203.0.113.1");
  assert.equal(await get("/player/rank", "203.0.113.1"), 503);

  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  Date.now = () => realNow() + 24 * 60 * 60 * 1000;
  assert.equal(await get("/player/rank", "203.0.113.1"), 200);
  assert.equal(await get("/match/m1/replay", "203.0.113.1"), 200);
});

test("whoever keeps asking after fifty refusals gets an empty one", async (t) => {
  const { get } = await start(t, { perVisitor: 5 * KB });
  await get("/player/rank", "203.0.113.1");
  for (let i = 0; i < 50; i += 1) assert.equal(await get("/player/rank", "203.0.113.1"), 503);
  assert.match(get.last.text, /daily_limit/);
  assert.equal(await get("/player/rank", "203.0.113.1"), 503);
  assert.equal(get.last.text, "");
  assert.deepEqual(get.last.names, ["connection", "content-length", "date", "keep-alive"], "and no header that could be left out");
});

// Without an address it is the host asking whether the service is alive.
test("the host's own check is never refused", async (t) => {
  const { get } = await start(t, { perVisitor: 5 * KB });
  for (let i = 0; i < 4; i += 1) assert.equal(await get("/player/rank"), 200);
});

// 5 GB a month is some 160 MB a day for everything together.
test("the limits are the ones worked out for the plan", () => {
  const mb = Object.fromEntries(Object.entries(LIMITS).map(([name, bytes]) => [name, bytes / 1024 / 1024]));
  assert.deepEqual(mb, { perVisitor: 60, heavyTotal: 120, heavyPerVisitor: 12, embeddedTotal: 30 });
});

test("files and long lists are the heavy ones, pages are not", () => {
  for (const path of [
    "/match/m1/replay", "/match/m1/analysis", "/match/m1/scoreboard", "/leaderboard/pc-eu/squad", "/player/heatmap/aggregate", "/player/steam/x/card.png",
    "/player/reports", "/Leaderboard/pc-eu/squad", "/MATCH/m1/replay", "/player/steam/x/card.PNG", "/player/steam/x/card.png/", "/Player/Heatmap/aggregate",
  ]) {
    assert.equal(isHeavyPath(path), true, path);
  }
  for (const path of ["/player/rank", "/player/extras", "/player/recent", "/player/live", "/seasons/pc-eu", "/census/distribution", "/bugreport/send"]) {
    assert.equal(isHeavyPath(path), false, path);
  }
});
