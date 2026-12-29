const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { fetchPubgJson, fetchTelemetryJson } = require("../modules/pubgTelemetry");
const { getPlayerReports } = require("../modules/getPlayerReports");
const { getPlayerSteamNameByUrl } = require("../modules/getPlayerSteamNameByUrl");

const realFetch = globalThis.fetch;
let signals;

beforeEach(() => {
  signals = [];
  globalThis.fetch = async (_url, options) => {
    signals.push(options?.signal);
    return { ok: true, status: 200, json: async () => [], text: async () => "[]" };
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

test("no outside service can hold a request open for ever", async () => {
  await fetchPubgJson("https://api.pubg.com/shards/steam/matches/m");
  await fetchTelemetryJson("https://telemetry.example/t.json");
  await getPlayerReports({ accountId: null, playerName: "Neo" });
  await getPlayerSteamNameByUrl("https://steamcommunity.com/id/neo");
  assert.equal(signals.length, 4);
  for (const signal of signals) assert.ok(signal instanceof AbortSignal);
});
