const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const matchRecord = require("./matchRecord");
const matchJobs = require("./matchJobs");
let builds;
let telemetryUrl;
matchRecord.getMatchRecord = async ({ shard, matchId }) => ({
  key: matchRecord.matchKey({ shard, matchId }), matchId, telemetryUrl,
  attributes: { mapName: "Baltic_Main", duration: 100, createdAt: "2026-01-01T00:00:00.000Z" },
  teams: [
    { rank: 1, teamId: 10, won: true, players: [{ accountId: "account.me", name: "Me", kills: 1 }] },
    { rank: 2, teamId: 20, won: false, players: [{ accountId: "account.foe", name: "Foe", kills: 0 }] },
  ],
});
matchJobs.runMatchJob = async (task) => {
  builds.push(task);
  return { bytes: new TextEncoder().encode(JSON.stringify(analyseTelemetry(telemetry, { accountId: task.focal?.accountId ?? null }))) };
};
delete require.cache[require.resolve("./getMatchAnalysis")];
const { getMatchAnalysis, analyseTelemetry } = require("./getMatchAnalysis");
const { __clearAnswers } = require("./matchAnswers");

const start = { _T: "LogMatchStart", weatherId: "Clear", characters: [{ character: { accountId: "account.me", name: "Me", teamId: 10 } }] };
const definition = { _T: "LogMatchDefinition", MatchId: "match.bro.competitive.pc-2018-42.steam.squad-fpp.eu.2026.09.08.21.abc" };
let telemetry;

const open = async (matchId, who = { accountId: "account.me" }, shard = "steam") =>
  JSON.parse(await getMatchAnalysis({ shard, matchId, ...who }));

beforeEach(() => {
  __clearAnswers();
  builds = [];
  telemetry = [definition, start];
  telemetryUrl = "https://telemetry.example/t.json";
});

test("the answer joins the match record with what the telemetry adds", async () => {
  const analysis = await open("m1");
  assert.deepEqual(Object.keys(analysis), [
    "matchId", "rawMapName", "mapName", "mapMax", "duration", "createdAt", "focalAccountId", "focalTeamId", "scoreboard",
    "region", "weather", "killFeed", "damage", "meds", "throws", "loadout", "environment", "timeline",
  ]);
  assert.deepEqual([analysis.mapName, analysis.region, analysis.weather, analysis.focalTeamId], ["Erangel", "eu", "Clear", 10]);
  assert.equal(analysis.scoreboard.teams[0].isFocalTeam, true);
});

test("an analysis whose telemetry says neither region nor weather reports both as null", async () => {
  telemetry = [{ ...start, weatherId: undefined }];
  const analysis = await open("m1");
  assert.deepEqual([analysis.region, analysis.weather], [null, null]);
});

test("a warm analysis is served without another build", async () => {
  const first = await open("m1");
  assert.deepEqual(await open("m1", { playerName: "ME" }), first, "the same player under his name");
  assert.deepEqual(await open("m1", { accountId: "account.me", playerName: "Foe" }), first, "the id decides");
  assert.equal(builds.length, 1);
});

test("another player of the match is another build", async () => {
  await open("m1");
  const foe = await open("m1", { accountId: "account.foe" });
  assert.equal(builds.length, 2);
  assert.equal(foe.focalAccountId, "account.foe");
});

test("everybody who did not play in the match shares one build", async () => {
  for (const who of [{ accountId: "account.x" }, { accountId: "account.y", playerName: "Me" }, { playerName: "Stranger" }, {}]) {
    const analysis = await open("m1", who);
    assert.deepEqual([analysis.focalAccountId, analysis.focalTeamId], [null, null]);
  }
  assert.equal(builds.length, 1);
  assert.equal(builds[0].focal, null);
});

test("every console link of a match shares one build", async () => {
  for (const shard of ["psn", "xbox", "xbl"]) await open("m2", undefined, shard);
  assert.equal(builds.length, 1);
});

test("a match without telemetry fails every time and blocks nothing", async () => {
  telemetryUrl = null;
  await assert.rejects(open("m1"), /Telemetry asset unavailable/);
  await assert.rejects(open("m1"), /Telemetry asset unavailable/);
  telemetryUrl = "https://telemetry.example/t.json";
  await open("m1");
});
