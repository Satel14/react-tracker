const { test } = require("node:test");
const assert = require("node:assert/strict");
const { extractHeatmapEvents } = require("./getMatchHeatmap");

// Focal player is identified via the killer/victim OBJECTS (no dmgInfo fallback needed here).
const telemetry = [
  { _T: "LogParachuteLanding", elapsedTime: 60,
    character: { accountId: "account.me", name: "Me", location: { x: 300000, y: 400000, z: 0 } } },
  { _T: "LogPlayerKillV2", elapsedTime: 120,
    killer: { accountId: "account.me", name: "Me", location: { x: 500000, y: 500000, z: 0 } },
    victim: { accountId: "account.foe", name: "Foe", location: { x: 510000, y: 520000, z: 0 } },
    killerDamageInfo: { damageCauserName: "WeapHK416_C", distance: 5000 } },
  { _T: "LogPlayerKillV2", elapsedTime: 180,
    killer: { accountId: "account.foe", name: "Foe", location: { x: 620000, y: 630000, z: 0 } },
    victim: { accountId: "account.me", name: "Me", location: { x: 600000, y: 700000, z: 0 } },
    killerDamageInfo: { damageCauserName: "WeapKar98k_C", distance: 12000 } },
  // unrelated kill between two other players — must be ignored
  { _T: "LogPlayerKillV2", elapsedTime: 200,
    killer: { accountId: "account.x", name: "X", location: { x: 1, y: 1, z: 0 } },
    victim: { accountId: "account.y", name: "Y", location: { x: 2, y: 2, z: 0 } } },
];

test("extractHeatmapEvents captures the focal player's landing as a drop point", () => {
  const events = extractHeatmapEvents(telemetry, { matchStartMs: 0, accountId: "account.me" });
  const drop = events.find((e) => e.type === "drop");
  assert.ok(drop);
  assert.equal(drop.x, 3000); // 300000 / 100
  assert.equal(drop.y, 4000);
  assert.equal(drop.time, 60); // from elapsedTime via telemetryUtils.eventTime
});

test("extractHeatmapEvents records a kill at the victim location with weapon + metre distance", () => {
  const events = extractHeatmapEvents(telemetry, { matchStartMs: 0, accountId: "account.me" });
  const kill = events.find((e) => e.type === "kill");
  assert.ok(kill);
  assert.equal(kill.x, 5100); // victim 510000 / 100
  assert.equal(kill.y, 5200);
  assert.equal(kill.victim, "Foe");
  assert.equal(kill.weapon, "WeapHK416_C");
  assert.equal(kill.distance, 50); // 5000 cm -> 50 m
});

test("extractHeatmapEvents records a death at the focal player's location", () => {
  const events = extractHeatmapEvents(telemetry, { matchStartMs: 0, accountId: "account.me" });
  const death = events.find((e) => e.type === "death");
  assert.ok(death);
  assert.equal(death.x, 6000); // focal victim 600000 / 100
  assert.equal(death.y, 7000);
  assert.equal(death.killer, "Foe");
  assert.equal(death.distance, 120); // 12000 cm -> 120 m
});

test("extractHeatmapEvents ignores kills that do not involve the focal player", () => {
  const events = extractHeatmapEvents(telemetry, { matchStartMs: 0, accountId: "account.me" });
  assert.equal(events.length, 3); // drop + 1 kill + 1 death only
});

// --- dmgInfo killer fallback (killer object absent) ---
const fallbackTelemetry = [
  // focal is the VICTIM; killer object absent, only dmgInfo.killerName present
  { _T: "LogPlayerKillV2", elapsedTime: 90,
    killer: null, dmgInfo: { killerName: "Sniper" },
    victim: { accountId: "account.me", name: "Me", location: { x: 600000, y: 700000, z: 0 } },
    killerDamageInfo: { damageCauserName: "WeapKar98k_C", distance: 12000 } },
  // focal is the KILLER by name only; killer object absent, dmgInfo.killerName == focal name
  { _T: "LogPlayerKillV2", elapsedTime: 110,
    killer: null, dmgInfo: { killerName: "Me" },
    victim: { accountId: "account.enemy", name: "Enemy", location: { x: 800000, y: 900000, z: 0 } },
    killerDamageInfo: { damageCauserName: "WeapMk14_C", distance: 3000 } },
];

test("extractHeatmapEvents resolves the killer name from dmgInfo when the killer object is absent (death)", () => {
  const events = extractHeatmapEvents(fallbackTelemetry, { matchStartMs: 0, accountId: "account.me", playerName: "Me" });
  const death = events.find((e) => e.type === "death");
  assert.ok(death, "a death event should be produced when focal is the victim");
  assert.equal(death.killer, "Sniper"); // fallback now resolves instead of null
  assert.equal(death.x, 6000);
});

test("extractHeatmapEvents classifies a kill when the focal player is only named in dmgInfo", () => {
  const events = extractHeatmapEvents(fallbackTelemetry, { matchStartMs: 0, accountId: "account.me", playerName: "Me" });
  const kill = events.find((e) => e.type === "kill");
  assert.ok(kill, "a kill event should be produced when dmgInfo.killerName matches the focal name");
  assert.equal(kill.victim, "Enemy");
  assert.equal(kill.distance, 30); // 3000 cm -> 30 m
});

// --- reading a player's matches ---
const { warmHeatmapMatches, heatPoints } = require("./getMatchHeatmap");
const { setRateLimited } = require("./playerRank/state");

const points = { drop: [{ x: 1, y: 2 }], kill: [], death: [] };
const warm = async (matchIds, readOne, signal) => {
  const stored = [];
  const store = async ({ matches }) => { stored.push(matches); };
  const { failed } = await warmHeatmapMatches({ shard: "psn", matchIds, accountId: "account.me", playerName: "Me" }, { readOne, store, signal });
  return { failed, stored };
};

test("warmHeatmapMatches reads each match in order and stores them in one go", async () => {
  const calls = [];
  const { failed, stored } = await warm(["m1", "m2"], async ({ matchId }) => { calls.push(matchId); return { rawMapName: "Baltic_Main", points }; });
  assert.deepEqual(calls, ["m1", "m2"]);
  assert.equal(failed, 0);
  assert.deepEqual(stored, [[
    { key: "console:account.me:Baltic_Main", matchId: "m1", points },
    { key: "console:account.me:Baltic_Main", matchId: "m2", points },
  ]]);
});

test("a match that cannot be read is counted and the rest go on", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const { failed, stored } = await warm(["m1", "m2", "m3"], async ({ matchId }) => {
    if (matchId !== "m2") throw new Error("build failed");
    return { rawMapName: "Baltic_Main", points };
  });
  assert.equal(failed, 2);
  assert.deepEqual(stored[0].map((m) => m.matchId), ["m2"]);
  assert.match(log.mock.calls[0].arguments[0], /heatmap of m1 failed: Error: build failed/);
});

test("a pause on player lookups does not stop matches, which PUBG does not count", async () => {
  setRateLimited();
  const { failed, stored } = await warm(["m1"], async () => ({ rawMapName: "Baltic_Main", points }));
  assert.deepEqual([failed, stored.length], [0, 1]);
});

test("a match the player was not in adds nothing and is no failure", async () => {
  const { failed, stored } = await warm(["m1"], async () => ({ rawMapName: "Baltic_Main", points: null }));
  assert.deepEqual([failed, stored], [0, []]);
});

test("nothing more is read for a visitor who left", async () => {
  const gone = new AbortController();
  const calls = [];
  await warm(["m1", "m2", "m3"], async ({ matchId }) => { calls.push(matchId); gone.abort(); return { rawMapName: "Baltic_Main", points }; }, gone.signal);
  assert.deepEqual(calls, ["m1"]);
});

test("warmHeatmapMatches caps the batch at 12 matches", async () => {
  const calls = [];
  await warm(Array.from({ length: 20 }, (_, i) => `m${i}`), async ({ matchId }) => { calls.push(matchId); return { rawMapName: "Baltic_Main", points }; });
  assert.equal(calls.length, 12);
});

test("heatPoints keeps the places alone, one list per layer", () => {
  assert.deepEqual(heatPoints(telemetry, { createdAt: "2026-01-01T00:00:00Z" }, { accountId: "account.me" }), {
    drop: [{ x: 3000, y: 4000 }],
    kill: [{ x: 5100, y: 5200 }],
    death: [{ x: 6000, y: 7000 }],
  });
});

// Players land 1-5 times a match (Taego's Comeback BR, redeploy towers) and the
// stream is not ordered, so "the first landing in the array" is not the drop.
// replay/landings.js documents exactly this and uses the smallest clock time
// instead. These points are persisted into the 60-match aggregate the user
// looks at, so one bad match pollutes the landing heatmap for good.
test("the drop is the earliest landing, not the first one in the stream", () => {
  const redeployFirst = [
    { _T: "LogParachuteLanding", elapsedTime: 900,
      character: { accountId: "account.me", name: "Me", location: { x: 900000, y: 900000, z: 0 } } },
    { _T: "LogParachuteLanding", elapsedTime: 60,
      character: { accountId: "account.me", name: "Me", location: { x: 300000, y: 400000, z: 0 } } },
  ];

  const drop = extractHeatmapEvents(redeployFirst, { matchStartMs: 0, accountId: "account.me" })
    .find((e) => e.type === "drop");

  assert.equal(drop.time, 60);
  assert.equal(drop.x, 3000);
  assert.equal(drop.y, 4000);
});

// A bleed-out ships a present-but-blank killerDamageInfo: damageCauserName
// "None" and distance 0. Taking the first block that exists rather than the
// first that names a weapon records the kill as an unnamed shot from zero
// metres -- the rule getMatchReplay and getMatchAnalysis were both fixed away
// from.
test("a blank damage block loses to the one that names the weapon", () => {
  const bleedOut = [
    { _T: "LogPlayerKillV2", elapsedTime: 120,
      killer: { accountId: "account.me", name: "Me", location: { x: 500000, y: 500000, z: 0 } },
      victim: { accountId: "account.foe", name: "Foe", location: { x: 510000, y: 520000, z: 0 } },
      killerDamageInfo: { damageCauserName: "None", distance: 0 },
      dBNODamageInfo: { damageCauserName: "WeapHK416_C", distance: 5000 } },
  ];

  const kill = extractHeatmapEvents(bleedOut, { matchStartMs: 0, accountId: "account.me" })
    .find((e) => e.type === "kill");

  assert.equal(kill.weapon, "WeapHK416_C");
  assert.equal(kill.distance, 50);
});

test("somebody else's kills are not added because the name in the request is theirs", () => {
  const events = extractHeatmapEvents(telemetry, { matchStartMs: 0, accountId: "account.me", playerName: "X" });
  assert.deepEqual(events.map((e) => e.type), ["drop", "kill", "death"]);
});
