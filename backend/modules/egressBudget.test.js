const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createEgressBudget, isHeavyPath } = require("./egressBudget");

const KB = 1024;

const start = async (t, options) => {
  const budget = createEgressBudget(options);
  const app = express();
  const body = "x".repeat(10 * KB);
  app.use(budget.limit);
  app.get(["/player/rank", "/match/m1/replay"], (_req, res) => res.send(body));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => new Promise((done) => { server.closeAllConnections(); server.close(done); }));
  const get = async (path, visitor) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers: { "cf-connecting-ip": visitor } });
    get.last = { cache: res.headers.get("cache-control"), text: await res.text() };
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

test("files and long lists are the heavy ones, pages are not", () => {
  for (const path of ["/match/m1/replay", "/match/m1/analysis", "/match/m1/scoreboard", "/leaderboard/pc-eu/squad", "/player/heatmap/aggregate", "/player/steam/x/card.png"]) {
    assert.equal(isHeavyPath(path), true, path);
  }
  for (const path of ["/player/rank", "/player/extras", "/player/recent", "/player/live", "/seasons/pc-eu", "/census/distribution", "/bugreport/send"]) {
    assert.equal(isHeavyPath(path), false, path);
  }
});
