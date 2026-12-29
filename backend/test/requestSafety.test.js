const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const registerRoutes = require("../routes");

// Validators and limiters answer before any handler runs, so nothing here may
// reach an upstream. A fetch that does is a failure, not a slow test.
const realFetch = globalThis.fetch;
let upstreamCalls = 0;

const startApp = () =>
  new Promise((resolve) => {
    const app = express();
    app.use(express.json());
    registerRoutes(app);
    const server = app.listen(0, "127.0.0.1", () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      upstreamCalls = 0;
      globalThis.fetch = async () => {
        upstreamCalls += 1;
        throw new Error("no upstream in this test");
      };
      resolve({
        request: (path, options) => realFetch(base + path, options),
        post: (path, body, visitor) =>
          realFetch(base + path, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(visitor && { "cf-connecting-ip": visitor }) },
            body: JSON.stringify(body),
          }),
        close: () =>
          new Promise((done) => {
            globalThis.fetch = realFetch;
            server.closeAllConnections();
            server.close(done);
          }),
      });
    });
  });

const ACCOUNT = `account.${"a".repeat(32)}`;

test("a platform has to be one plain platform name", async (t) => {
  const app = await startApp();
  t.after(app.close);

  const bodies = {
    "/api/player/rank": { gameId: "shroud" },
    "/api/player/extras": { gameId: "shroud" },
    "/api/player/locate": { gameId: "shroud" },
    "/api/player/launcher": { accountId: ACCOUNT },
    "/api/player/resolve": { gameIds: ["shroud"] },
  };
  for (const [path, body] of Object.entries(bodies)) {
    for (const platform of [["steam"], ["steam", "psn"], [], { 0: "steam" }, 7]) {
      const res = await app.post(path, { ...body, platform });
      assert.equal(res.status, 422, `${path} accepted ${JSON.stringify(platform)}`);
    }
  }
  assert.equal(upstreamCalls, 0);
});

test("names and ids are short single-line text", async (t) => {
  const app = await startApp();
  t.after(app.close);

  const long = "x".repeat(65);
  const cases = [
    ["/api/player/rank", { platform: "steam", gameId: long }],
    ["/api/player/rank", { platform: "steam", gameId: "a\nb" }],
    ["/api/player/extras", { platform: "steam", gameId: "a\u0000b" }],
    ["/api/player/resolve", { platform: "steam", gameIds: ["ok", "a\rb"] }],
    ["/api/player/reports", { playerName: long }],
    ["/api/player/reports", { playerName: "ok", accountId: long }],
    ["/api/player/reports", { playerName: "a\nb" }],
    ["/api/player/steamid", { text: "x".repeat(301) }],
    ["/api/player/heatmap/aggregate", { accountId: ACCOUNT, map: "Baltic_Main", matchIds: ["../players"] }],
  ];
  for (const [path, body] of cases) {
    const res = await app.post(path, body);
    assert.equal(res.status, 422, `${path} accepted ${JSON.stringify(body).slice(0, 80)}`);
  }
  assert.equal(upstreamCalls, 0);
});

test("a list that is too long is refused without reading its items", async (t) => {
  const app = await startApp();
  t.after(app.close);

  for (const [path, body] of [
    ["/api/player/resolve", { platform: "steam", gameIds: Array(20_000).fill(1) }],
    ["/api/player/heatmap/aggregate", { accountId: ACCOUNT, map: "Baltic_Main", matchIds: Array(20_000).fill(1) }],
  ]) {
    const startedAt = performance.now();
    const res = await app.post(path, body);
    const took = performance.now() - startedAt;
    assert.equal(res.status, 422, path);
    assert.ok(took < 250, `${path} held the server for ${Math.round(took)} ms`);
  }
});

test("each visitor has an allowance of their own", async (t) => {
  const app = await startApp();
  t.after(app.close);

  const ask = (visitor) => app.post("/api/player/launcher", { platform: "nintendo" }, visitor);
  for (let i = 0; i < 10; i += 1) assert.equal((await ask("203.0.113.1")).status, 422);
  assert.equal((await ask("203.0.113.1")).status, 429, "the eleventh request in a minute");
  assert.equal((await ask("203.0.113.2")).status, 422, "somebody else is not affected");
});

test("a visitor over the limit is told so in the word the pages know", async (t) => {
  const app = await startApp();
  t.after(app.close);

  const refusal = async (path, body) => {
    for (let i = 0; i < 200; i += 1) {
      const res = await app.post(path, body, "203.0.113.77");
      if (res.status === 429) return res.json();
      await res.arrayBuffer();
    }
    throw new Error(`${path} never refused`);
  };
  // The form counts only reports that passed its checks, so it gets a whole one.
  const bodies = { "/api/bugreport/send": { description: "x" } };
  for (const path of ["/api/player/rank", "/api/player/locate", "/api/player/launcher", "/api/player/heatmap/aggregate", "/api/bugreport/send"]) {
    const { status, code } = await refusal(path, bodies[path] || {});
    assert.deepEqual({ status, code }, { status: 429, code: "rate_limited" }, path);
  }
});

test("every route that costs something has a per-visitor limit", async (t) => {
  const app = await startApp();
  t.after(app.close);

  const post = (path) => [path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }];
  const routes = [
    post("/api/player/rank"),
    post("/api/player/extras"),
    post("/api/player/resolve"),
    post("/api/player/locate"),
    post("/api/player/launcher"),
    post("/api/player/steamid"),
    post("/api/player/reports"),
    post("/api/player/heatmap/aggregate"),
    post("/api/bugreport/send"),
    ["/api/player/live"],
    ["/api/player/recent"],
    ["/api/player/nintendo/x/card.png"],
    [`/api/match/${"x".repeat(65)}/replay`],
    [`/api/match/${"x".repeat(65)}/analysis`],
    [`/api/match/${"x".repeat(65)}/scoreboard`],
    ["/api/leaderboard/nowhere/squad"],
    ["/api/seasons/nowhere"],
    ["/api/census/distribution"],
  ];
  for (const [path, options] of routes) {
    const res = await app.request(path, options);
    assert.ok(res.headers.get("ratelimit-limit"), `${path} has no limit`);
    await res.arrayBuffer();
  }
});

test("bug reports from many addresses stop at a daily number", async (t) => {
  const app = await startApp();
  t.after(app.close);

  const answers = [];
  for (let i = 1; i <= 41; i += 1) {
    answers.push((await app.post("/api/bugreport/send", { description: "text" }, `198.51.100.${i}`)).status);
  }
  // Other tests in this file have used a few of the forty already.
  const refusedFrom = answers.indexOf(429);
  assert.ok(refusedFrom > 20, `refused from number ${refusedFrom + 1}`);
  assert.ok(answers.slice(refusedFrom).every((status) => status === 429));
});
