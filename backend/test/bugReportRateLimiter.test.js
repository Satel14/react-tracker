const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createBugReportLimiter, createDailyLimiter } = require("../modules/bugReportRateLimiter");

const startServer = () =>
  new Promise((resolve) => {
    const app = express();
    app.use(createBugReportLimiter({ windowMs: 60_000, limit: 2 }));
    app.post("/api/bugreport/send", (req, res) => res.status(200).json({ ok: true }));
    const server = app.listen(0, () => resolve({ server, port: server.address().port }));
  });

test("allows requests up to the limit, then returns 429", async () => {
  const { server, port } = await startServer();
  try {
    const url = `http://127.0.0.1:${port}/api/bugreport/send`;
    const r1 = await fetch(url, { method: "POST" });
    const r2 = await fetch(url, { method: "POST" });
    const r3 = await fetch(url, { method: "POST" });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("all senders together have a daily limit, and a mistyped form does not count", async (t) => {
  const app = express();
  let answer = 200;
  app.post("/send", createDailyLimiter({ limit: 2 }), (_req, res) => res.status(answer).json({}));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => new Promise((done) => { server.closeAllConnections(); server.close(done); }));
  let body;
  const send = async (visitor) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/send`, { method: "POST", headers: { "cf-connecting-ip": visitor } });
    body = await res.json();
    return res.status;
  };

  answer = 422;
  for (let i = 0; i < 5; i += 1) assert.equal(await send("203.0.113.1"), 422);
  answer = 200;
  assert.equal(await send("203.0.113.1"), 200);
  assert.equal(await send("203.0.113.2"), 200);
  assert.equal(await send("203.0.113.3"), 429);
  assert.equal(body.code, "daily_limit", "the form must not promise that an hour helps");
});
