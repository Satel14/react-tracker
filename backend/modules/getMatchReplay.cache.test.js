const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

// The record and the worker are replaced before getMatchReplay.js picks them up.
const matchRecord = require("./matchRecord");
const matchJobs = require("./matchJobs");
let builds;
let failNext;
matchJobs.wakeWorker = () => {};
matchRecord.getMatchRecord = async ({ shard, matchId }) => ({
  key: matchRecord.matchKey({ shard, matchId }), matchId, telemetryUrl: "https://telemetry.example/t.json", attributes,
  teams: [{ teamId: 1, players: [{ accountId: "account.alpha", name: "Alpha" }] }, { teamId: 2, players: [{ accountId: "account.bravo", name: "Bravo" }] }],
});
matchJobs.runMatchJob = async (task) => {
  builds.push(task);
  if (failNext) {
    failNext = false;
    throw new Error("telemetry failed");
  }
  return packReplay({ matchId: task.match.matchId, ...parseReplayTelemetry(telemetry, { matchAttributes: task.match.attributes }) });
};
delete require.cache[require.resolve("./getMatchReplay")];
const { getMatchReplay, parseReplayTelemetry, packReplay, replayFor } = require("./getMatchReplay");
const { __clearAnswers } = require("./matchAnswers");
const { failureCode } = require("./failure");

const ORDINARY = { mapName: "Baltic_Main", matchType: "official", duration: 100, createdAt: "2026-01-01T00:00:00.000Z" };
let attributes = ORDINARY;
const seat = (accountId, name, teamId) => ({ character: { accountId, name, teamId } });
const position = (accountId, name, teamId, x) => ({
  _T: "LogPlayerPosition", common: { isGame: 1 }, elapsedTime: 10,
  character: { accountId, name, teamId, location: { x, y: x, z: 0 } },
});
const telemetry = [
  { _T: "LogMatchStart", characters: [
    seat("account.alpha", "Alpha", 1), seat("account.mate", "Ґанок", 1), seat("account.bravo", "Bravo", 2), seat("ai.1", "x\",\"isFocal\":false", null),
  ] },
  position("account.alpha", "Alpha", 1, 100000),
  position("account.bravo", "Bravo", 2, 200000),
];

const open = async (matchId, who, shard = "steam") => JSON.parse(await getMatchReplay({ shard, matchId, ...who }));
const highlighted = (replay) => replay.players.filter((p) => p.isFocal).map((p) => p.name);

beforeEach(() => {
  __clearAnswers();
  attributes = ORDINARY;
  builds = [];
  failNext = false;
});

test("one build serves every viewer of a match, each with their own team highlighted", async () => {
  const alpha = await open("m1", { accountId: "account.alpha" });
  const bravo = await open("m1", { accountId: "account.bravo" });
  assert.equal(builds.length, 1);

  assert.deepEqual(highlighted(alpha), ["Alpha", "Ґанок"]);
  assert.deepEqual([alpha.focalAccountId, alpha.focalTeamId], ["account.alpha", 1]);
  assert.deepEqual(highlighted(bravo), ["Bravo"]);
  assert.deepEqual([bravo.focalAccountId, bravo.focalTeamId], ["account.bravo", 2]);
});

test("the highlighted answer is exactly what a build for that viewer would be", () => {
  const packed = packReplay({ matchId: "m1", ...parseReplayTelemetry(telemetry, { matchAttributes: attributes }) });
  for (const who of [{ accountId: "account.alpha" }, { accountId: "account.bravo", playerName: "Alpha" }, { playerName: "alpha" }, { accountId: "ai.1" }, { accountId: "account.nobody" }, { playerName: "" }, {}]) {
    const own = { matchId: "m1", ...parseReplayTelemetry(telemetry, { matchAttributes: attributes, ...who }) };
    assert.deepEqual(JSON.parse(replayFor(packed, who)), JSON.parse(JSON.stringify(own)), JSON.stringify(who));
  }
});

test("an id with somebody else's name does not change what the next viewer sees", async () => {
  const mixed = await open("m1", { accountId: "account.alpha", playerName: "Bravo" });
  const honest = await open("m1", { accountId: "account.alpha", playerName: "Alpha" });
  assert.deepEqual(highlighted(mixed), ["Alpha", "Ґанок"]);
  assert.deepEqual(honest, mixed);
});

test("twenty requests at once are one build", async () => {
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => open("m1", { accountId: i % 2 ? "account.alpha" : "account.bravo" })));
  assert.equal(builds.length, 1);
  assert.deepEqual(highlighted(all[0]), ["Bravo"]);
  assert.deepEqual(highlighted(all[1]), ["Alpha", "Ґанок"]);
});

test("a warm replay is served without another build, a failed one is tried again", async () => {
  failNext = true;
  await assert.rejects(open("m1", {}), /telemetry failed/);
  const first = await open("m1", { accountId: "account.alpha" });
  assert.deepEqual(await open("m1", { accountId: "account.alpha" }), first);
  assert.equal(builds.length, 2);
});

test("every console link of a match shares one build", async () => {
  for (const shard of ["psn", "xbox", "xbl"]) await open("m2", { accountId: "account.alpha" }, shard);
  assert.equal(builds.length, 1);
});

test("an arena without a map of its own has no replay, and nothing is downloaded for it", async () => {
  attributes = { ...ORDINARY, mapName: "Italy_TDM_Main", matchType: "arcade" };
  await assert.rejects(open("m1", {}), (e) => failureCode(e) === "not_found" && e.message === "No replay for this mode");
  assert.equal(builds.length, 0);

  attributes = { ...ORDINARY, matchType: "arcade" };
  assert.equal((await open("m2", {})).mapName, "Erangel", "arcade on a known map");
  attributes = { ...ORDINARY, mapName: "Future_Main" };
  assert.equal((await open("m3", {})).mapName, "Future", "a new battle royale map");
});

test("the worker is told whose own events the next tabs will need", async () => {
  await open("m1", { accountId: "account.bravo", playerName: "Alpha" });
  assert.deepEqual(builds[0].focal, { accountId: "account.bravo", name: "Bravo", teamId: 2 });
  assert.equal(builds[0].match.teams, undefined, "the scoreboard stays on this side");
});
