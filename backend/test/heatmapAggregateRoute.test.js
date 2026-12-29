const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const heatmap = require("../modules/getMatchHeatmap");
let warmCalls = 0;
let broken = null;
heatmap.warmHeatmapMatches = async () => {
  warmCalls += 1;
  if (broken) throw broken;
  return { failed: 1 };
};
delete require.cache[require.resolve("../controllers/player")];
delete require.cache[require.resolve("../routes/player")];
const registerPlayerRoutes = require("../routes/player");
const { createHeatmapAggregateLimiter } = require("../modules/heatmapAggregateRateLimiter");

const startRouteServer = () =>
  new Promise((resolve) => {
    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    const router = express.Router();
    registerPlayerRoutes(router);
    app.use(router);
    const server = app.listen(0, () => resolve({ server, port: server.address().port }));
  });

// Per-request client IP, so the route's own shared limiter can never be the reason a validator assertion fails.
const postAggregate = async (port, body, ip) => {
  const response = await fetch(`http://127.0.0.1:${port}/api/player/heatmap/aggregate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
    body: JSON.stringify(body),
  });
  return { status: response.status, cache: response.headers.get("cache-control"), body: await response.json() };
};

const MATCH = "1fdfedd8-25ad-47c6-8c06-4d6e1c401d89";
const validBody = { shard: "steam", accountId: "account.me", map: "Baltic_Main", matchIds: [MATCH] };

test("the aggregate route rejects malformed bodies with 422 and never reaches the loader", async () => {
  const { server, port } = await startRouteServer();
  warmCalls = 0;
  try {
    const badBodies = {
      "matchIds is not an array": { ...validBody, matchIds: MATCH },
      "too many matchIds": { ...validBody, matchIds: Array(13).fill(MATCH) },
      "a 5000-character matchId": { ...validBody, matchIds: ["x".repeat(5000)] },
      "something else than a matchId": { ...validBody, matchIds: [MATCH, "m1"] },
      "a bogus shard": { ...validBody, shard: "nintendo" },
      "a 5000-character playerName": { ...validBody, accountId: null, playerName: "x".repeat(5000) },
    };

    let n = 0;
    for (const [label, body] of Object.entries(badBodies)) {
      n += 1;
      const res = await postAggregate(port, body, `10.0.0.${n}`);
      assert.equal(res.status, 422, label);
      assert.equal(res.body.status, 422, label);
    }

    assert.equal(warmCalls, 0, "no malformed body may reach warmHeatmapMatches");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a well-formed body still passes validation and reaches the handler", async () => {
  const { server, port } = await startRouteServer();
  warmCalls = 0;
  try {
    const res = await postAggregate(port, validBody, "10.0.1.1");
    assert.equal(res.status, 200);
    assert.equal(warmCalls, 1);
    assert.equal(res.body.data.failed, 1, "the page is told how many matches could not be read");

    const { matchIds, ...withoutMatchIds } = validBody; // eslint-disable-line no-unused-vars
    const omitted = await postAggregate(port, withoutMatchIds, "10.0.1.2");
    assert.equal(omitted.status, 200);
    assert.equal(warmCalls, 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// The validator is optional({ nullable: true }), so an explicit null is a valid
// body -- but a destructuring default only fires on undefined, so the null went
// straight through to shardForMatch, which throws "Invalid shard". A body the
// validator accepts must not then 500.
test("an explicitly null shard falls back to the default rather than throwing", async () => {
  const { server, port } = await startRouteServer();
  warmCalls = 0;
  try {
    const res = await postAggregate(port, { ...validBody, shard: null }, "10.0.5.1");
    // The catch-all answers 200 with a message rather than data, so the status
    // alone cannot tell a served aggregate from a swallowed "Invalid shard".
    assert.equal(res.status, 200);
    assert.ok(res.body.data, `no aggregate came back: ${JSON.stringify(res.body)}`);
    assert.equal(warmCalls, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a failure of the maps is named, never remembered, and leaves a line in the log", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const { server, port } = await startRouteServer();
  broken = new TypeError("the points file is broken");
  try {
    const { status, cache, body } = await postAggregate(port, validBody, "10.0.6.1");
    assert.deepEqual([status, cache, body.code, body.data], [200, "no-store", "error", undefined]);
    assert.match(log.mock.calls[0].arguments[0], /^\[MATCH\] heatmap of Baltic_Main failed: TypeError: the points file is broken \| at /);
  } finally {
    broken = null;
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the pre-existing 400 guards keep their status and never reach the loader", async () => {
  const { server, port } = await startRouteServer();
  warmCalls = 0;
  try {
    const noPlayer = await postAggregate(port, { ...validBody, accountId: null }, "10.0.2.1");
    assert.equal(noPlayer.status, 400);
    assert.match(noPlayer.body.message, /accountId or playerName/);

    const noMap = await postAggregate(port, { ...validBody, map: null }, "10.0.2.2");
    assert.equal(noMap.status, 400);
    assert.match(noMap.body.message, /map is required/);

    assert.equal(warmCalls, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the aggregate limiter returns 429 once the per-window limit is spent", async () => {
  const app = express();
  app.use(createHeatmapAggregateLimiter({ windowMs: 60_000, limit: 2 }));
  app.post("/api/player/heatmap/aggregate", (req, res) => res.status(200).json({ status: 200 }));
  const { server, port } = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve({ server: s, port: s.address().port }));
  });
  try {
    const url = `http://127.0.0.1:${port}/api/player/heatmap/aggregate`;
    const first = await fetch(url, { method: "POST" });
    const second = await fetch(url, { method: "POST" });
    const third = await fetch(url, { method: "POST" });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 429);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the registered route itself is rate limited, not just the limiter module", async () => {
  const { server, port } = await startRouteServer();
  try {
    // The page asks for one match at a time: a few maps have to fit in a minute.
    const statuses = [];
    for (let i = 0; i < 41; i += 1) {
      const { status } = await postAggregate(port, validBody, "203.0.113.7");
      statuses.push(status);
    }
    assert.deepEqual(statuses, [...Array(40).fill(200), 429]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
