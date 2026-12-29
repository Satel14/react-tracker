const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { fetchPubgJson, fetchTelemetryEvents } = require("../modules/pubgTelemetry");
const { getPlayerReports } = require("../modules/getPlayerReports");
const { getPlayerSteamNameByUrl } = require("../modules/getPlayerSteamNameByUrl");
const EmailController = require("../controllers/email");

const realFetch = globalThis.fetch;
let signals;

beforeEach(() => {
  signals = [];
  globalThis.fetch = async (_url, options) => {
    signals.push(options?.signal);
    return new Response("[]");
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

test("no outside service can hold a request open for ever", async () => {
  await fetchPubgJson("https://api.pubg.com/shards/steam/matches/m");
  // Nobody listens on port 1, so the direct download hands over to fetch.
  await fetchTelemetryEvents("http://127.0.0.1:1/t.json", { lobby: new Set() });
  await getPlayerReports({ accountId: null, playerName: "Neo" });
  await getPlayerSteamNameByUrl("https://steamcommunity.com/id/neo");
  process.env.RESEND_API_KEY = "re_test_key";
  const res = { status: () => res, json: () => res };
  await EmailController.sendBugReport({ body: { description: "It broke" } }, res);
  assert.equal(signals.length, 5);
  for (const signal of signals) assert.ok(signal instanceof AbortSignal);
});

test("the same report sent again carries the same key, another one does not", async () => {
  process.env.RESEND_API_KEY = "re_test_key";
  const keys = [];
  globalThis.fetch = async (_url, { headers }) => {
    keys.push(new Headers(headers).get("idempotency-key"));
    return new Response("{}");
  };
  const res = { status: () => res, json: () => res };
  for (const body of [{ name: "Neo", description: "It broke" }, { name: "Neo", description: "It broke" }, { name: "Neo", description: "It broke again" }]) {
    await EmailController.sendBugReport({ body }, res);
  }
  assert.match(keys[0], /^[0-9a-f]{64}$/);
  assert.equal(keys[1], keys[0]);
  assert.notEqual(keys[2], keys[0]);
});
