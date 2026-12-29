const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { getMatchRecord, getMatchScoreboard, playerIn } = require("./matchRecord");
const { isRateLimited, matchRegionCache } = require("./playerRank/state");
const { CALLS_PER_CLIENT, withClient, spendCall } = require("./playerRank/clientBudget");
const { failureCode } = require("./failure");

const participant = (id, playerId, name, kills) =>
  ({ type: "participant", id, attributes: { stats: { playerId, name, kills, damageDealt: 100, timeSurvived: 900, deathType: "byplayer" } } });
const team = (teamId, rank, ids) => ({
  type: "roster", id: `r${teamId}`, attributes: { won: String(rank === 1), stats: { rank, teamId } },
  relationships: { participants: { data: ids.map((id) => ({ type: "participant", id })) } },
});
const answer = (id) => ({
  data: {
    id, attributes: { mapName: "Baltic_Main", duration: 1800, createdAt: "2026-12-20T18:00:00Z" },
    relationships: { assets: { data: [{ type: "asset", id: "a1" }] } },
  },
  included: [
    participant("p1", "account.alice", "Alice", 3),
    participant("p2", "account.bob", "Bob", 5),
    participant("p3", "ai.7", "Botty", 0),
    team(4, 2, ["p1", "p3"]),
    team(9, 1, ["p2"]),
    { type: "asset", id: "a1", attributes: { URL: TELEMETRY } },
  ],
});

const TELEMETRY = "https://telemetry.example/t.json";
const firstLines = `[{"MatchId":"match.bro.official.pc-2018-44.steam.squad-fpp.na.2026.12.20.18.x","_T":"LogMatchDefinition"},{"acc`;

const realFetch = globalThis.fetch;
let asked;
let reply;
let head;
let n = 0;
let matchId;
beforeEach(() => {
  n += 1;
  matchId = `match-${n}`;
  asked = [];
  reply = (url) => Response.json(answer(String(url).split("/").at(-1)));
  head = () => new Response(firstLines, { status: 206 });
  globalThis.fetch = async (url, options) => {
    asked.push(String(url));
    return String(url) === TELEMETRY ? head(options) : reply(url);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

test("the scoreboard comes from the match record, the region from the first lines of the telemetry", async () => {
  let range;
  head = ({ headers }) => { range = headers.Range; return new Response(firstLines, { status: 206 }); };
  const board = await getMatchScoreboard({ shard: "steam", matchId, accountId: "account.alice" });
  assert.deepEqual(asked, [`https://api.pubg.com/shards/steam/matches/${matchId}`, TELEMETRY]);
  assert.equal(range, "bytes=0-16383");
  assert.deepEqual({ ...board, scoreboard: null }, {
    matchId, rawMapName: "Baltic_Main", mapName: "Erangel", mapMax: 8160, duration: 1800,
    createdAt: "2026-12-20T18:00:00Z", region: "na", focalAccountId: "account.alice", focalTeamId: 4, scoreboard: null,
  });
  assert.deepEqual(board.scoreboard.teams.map((t) => [t.rank, t.isFocalTeam]), [[1, false], [2, true]]);
  assert.deepEqual(board.scoreboard.teams[1].players.map((p) => [p.name, p.isFocal]), [["Alice", true], ["Botty", false]]);
  assert.equal(board.scoreboard.totalPlayers, 3);
});

test("two viewers of one match share the record but not the highlight", async () => {
  const alice = await getMatchScoreboard({ shard: "steam", matchId, accountId: "account.alice" });
  const bob = await getMatchScoreboard({ shard: "steam", matchId, playerName: "bOB" });
  assert.equal(asked.length, 2, "one record, one look at the region");
  assert.equal(bob.focalAccountId, "account.bob");
  assert.equal(alice.scoreboard.teams[1].isFocalTeam, true);
  assert.equal(bob.scoreboard.teams[1].isFocalTeam, false);
});

test("requests at the same moment make one call, and a failure is not kept", async () => {
  await Promise.all([1, 2, 3].map(() => getMatchRecord({ shard: "steam", matchId })));
  assert.equal(asked.length, 1);

  reply = () => new Response("{}", { status: 500 });
  await assert.rejects(getMatchRecord({ shard: "steam", matchId: `${matchId}-b` }), (e) => failureCode(e) === "unavailable");
  reply = (url) => Response.json(answer(String(url).split("/").at(-1)));
  await getMatchRecord({ shard: "steam", matchId: `${matchId}-b` });
});

test("a match PUBG does not know is asked about once in ten minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 20) });
  reply = () => new Response("{}", { status: 404 });
  const ask = () => getMatchRecord({ shard: "steam", matchId });
  const isGone = (e) => failureCode(e) === "not_found" && e.message === "Match not found";
  await assert.rejects(ask(), isGone);
  t.mock.timers.tick(10 * 60 * 1000 - 1);
  await assert.rejects(ask(), isGone);
  assert.equal(asked.length, 1);

  t.mock.timers.tick(1);
  reply = (url) => Response.json(answer(String(url).split("/").at(-1)));
  assert.equal((await ask()).matchId, matchId);
});

test("the list of unknown matches does not grow with every made-up id", async () => {
  reply = () => new Response("{}", { status: 404 });
  const first = { shard: "steam", matchId };
  await assert.rejects(getMatchRecord(first));
  for (let i = 0; i < 1000; i += 1) await assert.rejects(getMatchRecord({ shard: "steam", matchId: `${matchId}-${i}` }));
  asked = [];
  await assert.rejects(getMatchRecord(first));
  assert.equal(asked.length, 1, "the oldest is forgotten");
});

test("a visitor looks up a limited number of matches a minute, and known ones cost nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 21) });
  const ask = (n, visitor = "a") => getMatchRecord({ shard: "steam", matchId: `${matchId}-${n}` }, { visitor });
  for (let n = 1; n <= CALLS_PER_CLIENT; n += 1) await Promise.all([ask(n), ask(n)]);
  await assert.rejects(ask("next"), (e) => failureCode(e) === "rate_limited");
  await ask(CALLS_PER_CLIENT);
  assert.equal(asked.length, CALLS_PER_CLIENT);
  assert.equal(isRateLimited(), false, "PUBG has refused nothing");
  assert.equal(withClient("a", spendCall), true, "player lookups have a share of their own");

  await ask("next", "b");
  t.mock.timers.tick(60 * 1000);
  await ask("a minute later");
  assert.equal(asked.length, CALLS_PER_CLIENT + 2);
});

test("a record without teams is no scoreboard, and is asked for again", async () => {
  reply = (url) => Response.json({ ...answer(String(url).split("/").at(-1)), included: [] });
  await assert.rejects(getMatchScoreboard({ shard: "steam", matchId }), /no teams/);
  reply = (url) => Response.json(answer(String(url).split("/").at(-1)));
  assert.equal((await getMatchScoreboard({ shard: "steam", matchId })).scoreboard.totalTeams, 2);
});

test("consoles share one shard, xbl links included", async () => {
  for (const shard of ["psn", "xbox", "xbl"]) await getMatchRecord({ shard, matchId });
  assert.deepEqual(asked, [`https://api.pubg.com/shards/console/matches/${matchId}`]);
});

test("a bad shard or no match id is refused before any call", async () => {
  await assert.rejects(getMatchRecord({ shard: "steam/../x", matchId }), /Invalid shard/);
  await assert.rejects(getMatchRecord({ shard: "steam", matchId: "" }), /matchId is required/);
  assert.equal(asked.length, 0);
});

test("a region known from the match cards is not read again, an unreadable one is no failure", async () => {
  matchRegionCache.set(matchId, "eu");
  assert.equal((await getMatchScoreboard({ shard: "steam", matchId })).region, "eu");
  assert.equal(asked.length, 1);

  head = () => new Response("no", { status: 503 });
  const other = { shard: "steam", matchId: `${matchId}-b` };
  const board = await getMatchScoreboard(other);
  assert.deepEqual([board.region, board.scoreboard.totalTeams], [null, 2]);
  head = () => new Response(firstLines, { status: 206 });
  assert.equal((await getMatchScoreboard(other)).region, "na", "and is tried again");

  reply = (url) => {
    const { data, included } = answer(String(url).split("/").at(-1));
    return Response.json({ data, included: included.filter((item) => item.type !== "asset") });
  };
  assert.equal((await getMatchScoreboard({ shard: "steam", matchId: `${matchId}-c` })).region, null, "no telemetry, no region");
});

test("the player asked for is found by id, by name only without one", async () => {
  const record = await getMatchRecord({ shard: "steam", matchId });
  const bob = { accountId: "account.bob", name: "Bob", teamId: 9 };
  assert.deepEqual(playerIn(record, { accountId: "account.bob", playerName: "Alice" }), bob);
  assert.deepEqual(playerIn(record, { playerName: " bob " }), bob);
  assert.equal(playerIn(record, { accountId: "account.nobody", playerName: "Bob" }), null);
  assert.equal(playerIn(record, {}), null);
});

// Last in the file: the pause it starts is shared.
test("only a real refusal of the match itself starts the pause, and the pause stops no match", async () => {
  reply = () => new Response("{}", { status: 404 });
  await assert.rejects(getMatchRecord({ shard: "steam", matchId: `${matchId}-gone` }), (e) => failureCode(e) === "not_found");
  assert.equal(isRateLimited(), false);

  reply = () => new Response("{}", { status: 429 });
  await assert.rejects(getMatchRecord({ shard: "steam", matchId }), (e) => failureCode(e) === "rate_limited");
  assert.equal(isRateLimited(), true);

  reply = (url) => Response.json(answer(String(url).split("/").at(-1)));
  assert.equal((await getMatchRecord({ shard: "steam", matchId })).matchId, matchId);
});
