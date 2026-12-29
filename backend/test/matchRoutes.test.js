const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const zlib = require("node:zlib");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const express = require("express");

const registerPlayerRoutes = require("../routes/player");
const { __setWorker } = require("../modules/matchJobs");
const { __clearAnswers } = require("../modules/matchAnswers");
const { CALLS_PER_CLIENT, __resetClientBudget } = require("../modules/playerRank/clientBudget");

// The match routes from the request to the answer, with the real worker thread.
// PUBG and its file host are a local server; the worker downloads from it.
const at = (x, y) => ({ x: x * 100, y: y * 100, z: 0 });
const actor = (id, teamId, x, y) => ({ accountId: `account.${id}`, name: id, teamId, health: 100, location: at(x, y) });
const alice = actor("alice", 1, 1000, 1000);
const mate = actor("mate", 1, 1010, 1000);
const bob = actor("bob", 2, 2000, 2000);
const iso = (t) => new Date(Date.UTC(2026, 11, 20, 18, 0, t)).toISOString();
const event = (_T, t, body) => ({ _T, ...body, common: { isGame: 1 }, _D: iso(t) });
const played = (padding = 0) => [
  event("LogMatchDefinition", 0, { MatchId: "match.bro.official.pc-2018-44.steam.squad-fpp.eu.2026.12.20.18.x" }),
  event("LogMatchStart", 0, { weatherId: "Clear", characters: [alice, mate, bob].map((character) => ({ character })) }),
  ...Array.from({ length: 60 }, (_, i) => [alice, mate, bob].map((character) =>
    event("LogPlayerPosition", i * 10, { character, elapsedTime: i * 10 }))).flat(),
  event("LogParachuteLanding", 60, { character: alice, distance: 100 }),
  event("LogItemEquip", 100, { character: alice, item: { itemId: "Item_Weapon_HK416_C", category: "Weapon", subCategory: "Main" } }),
  event("LogItemEquip", 100, { character: bob, item: { itemId: "Item_Weapon_AK47_C", category: "Weapon", subCategory: "Main" } }),
  event("LogPlayerKillV2", 500, { killer: alice, victim: bob, killerDamageInfo: { damageCauserName: "WeapHK416_C", distance: 5000 } }),
  ...Array.from({ length: padding }, (_, i) => event("LogPlayerPosition", 600 + i, { character: alice, elapsedTime: 600 + i, padding: "x".repeat(200) })),
];
const participant = (id, a) => ({ type: "participant", id, attributes: { stats: { playerId: a.accountId, name: a.name, kills: a === alice ? 1 : 0 } } });
const roster = (teamId, rank, ids) => ({
  type: "roster", id: `r${teamId}`, attributes: { won: String(rank === 1), stats: { rank, teamId } },
  relationships: { participants: { data: ids.map((id) => ({ type: "participant", id })) } },
});

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [GONE, REFUSED, CUT_OFF, DAMAGED, HUGE, ARENA] = [901, 902, 903, 904, 905, 906].map(uuid);

const realFetch = globalThis.fetch;
let upstream;
let api;
let base;
let calls;
let hold;
let headRefused;

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, "127.0.0.1", () => resolve(server));
});
const addressOf = (server) => `http://127.0.0.1:${server.address().port}`;

before(async () => {
  upstream = await listen(async (req, res) => {
    const id = req.url.split("/").at(-1);
    const json = (body, headers = {}) => { res.writeHead(200, headers); res.end(body); };
    if (req.url.includes("/matches/")) {
      calls.push(`record ${id}`);
      if (id === GONE) { res.writeHead(404); return res.end("{}"); }
      return json(JSON.stringify({
        data: { id, attributes: { ...(id === ARENA ? { mapName: "Italy_TDM_Main", matchType: "arcade" } : { mapName: "Baltic_Main" }), duration: 700, createdAt: iso(0) }, relationships: { assets: { data: [{ id: "a" }] } } },
        included: [participant("p1", alice), participant("p2", mate), participant("p3", bob), roster(1, 1, ["p1", "p2"]), roster(2, 2, ["p3"]),
          { type: "asset", id: "a", attributes: { URL: `${addressOf(upstream)}/telemetry/${id}` } }],
      }));
    }
    if (req.headers.range) {
      calls.push(`head ${id}`);
      if (headRefused) { res.writeHead(503); return res.end(); }
      res.writeHead(206);
      return res.end(JSON.stringify(played()).slice(0, 1000));
    }
    calls.push(`telemetry ${id}`);
    await hold;
    if (id === REFUSED) { res.writeHead(503); return res.end(); }
    if (id === CUT_OFF) { res.writeHead(200); res.write("[{"); return setTimeout(() => res.destroy(), 20); }
    if (id === DAMAGED) return json("[{\"_T\":\"LogMatchStart\",oops}]");
    return json(zlib.gzipSync(JSON.stringify(played(id === HUGE ? 60_000 : 0))), { "content-encoding": "gzip" });
  });
  globalThis.fetch = (url, options) => realFetch(String(url).replace("https://api.pubg.com", addressOf(upstream)), options);
  const app = express();
  app.use(express.json());
  registerPlayerRoutes(app);
  api = await new Promise((resolve) => { const server = app.listen(0, "127.0.0.1", () => resolve(server)); });
  base = addressOf(api);
});
after(() => {
  globalThis.fetch = realFetch;
  for (const server of [api, upstream]) {
    server.closeAllConnections();
    server.close();
  }
});
beforeEach(() => {
  __clearAnswers();
  __resetClientBudget();
  calls = [];
  hold = null;
  headRefused = false;
});

const get = async (url, options) => {
  const res = await realFetch(base + url, options);
  return { status: res.status, cache: res.headers.get("cache-control"), type: res.headers.get("content-type"), body: await res.json() };
};
const downloads = () => calls.filter((call) => call.startsWith("telemetry"));
let n = 0;
const fresh = () => uuid((n += 1));

test("a replay travels from the worker to the page, highlighted for its viewer", async () => {
  const id = fresh();
  const { status, cache, type, body } = await get(`/api/match/${id}/replay?accountId=account.alice&playerName=alice`);
  assert.equal(status, 200);
  assert.match(type, /application\/json/);
  assert.equal(cache, "public, max-age=86400");
  assert.equal(body.status, 200);
  assert.deepEqual([body.data.matchId, body.data.format, body.data.mapName, body.data.region], [id, 8, "Erangel", "eu"]);
  assert.deepEqual(body.data.players.map((p) => [p.name, p.isFocal, p.deathTime]), [["alice", true, null], ["mate", true, null], ["bob", false, 500]]);
});

test("the tabs of one match cost one download, another viewer's replay none", async () => {
  const id = fresh();
  await get(`/api/match/${id}/replay?accountId=account.alice`);
  const { body, cache } = await get(`/api/match/${id}/analysis?accountId=account.alice`);
  assert.equal(cache, "public, max-age=86400");
  assert.deepEqual(body.data.loadout.weapons.map((w) => w.name), ["M416"]);
  assert.equal(body.data.killFeed[0].isFocalKill, true);
  assert.equal(body.data.scoreboard.teams[0].isFocalTeam, true);

  const other = await get(`/api/match/${id}/replay?accountId=account.bob`);
  assert.equal(other.body.data.focalTeamId, 2);
  assert.deepEqual(calls, [`record ${id}`, `telemetry ${id}`]);

  const bobs = await get(`/api/match/${id}/analysis?accountId=account.bob`);
  assert.deepEqual(bobs.body.data.loadout.weapons.map((w) => w.name), ["AKM"], "a player's own events are read for that player");
});

test("the scoreboard does not wait for the telemetry", async () => {
  const id = fresh();
  const { body, cache } = await get(`/api/match/${id}/scoreboard?accountId=account.bob`);
  assert.equal(cache, "public, max-age=86400");
  assert.deepEqual([body.data.focalTeamId, body.data.scoreboard.totalPlayers, body.data.region], [2, 3, "eu"]);
  assert.deepEqual(calls, [`record ${id}`, `head ${id}`]);
});

test("a scoreboard is kept by the browser once it names the server region", async () => {
  const id = fresh();
  const ask = async () => {
    const { cache, body } = await get(`/api/match/${id}/scoreboard`);
    return [body.data.region, cache];
  };
  headRefused = true;
  assert.deepEqual(await ask(), [null, "no-store"]);
  headRefused = false;
  assert.deepEqual(await ask(), ["eu", "public, max-age=86400"]);
});

test("a failure is named, never kept by the browser, and logged only when it is news", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const failure = async (id, page = "replay") => {
    const { status, cache, body } = await get(`/api/match/${id}/${page}`);
    assert.equal(status, 200);
    assert.equal(cache, "no-store");
    assert.equal(body.data, undefined);
    assert.ok(body.message);
    return body.code;
  };
  assert.equal(await failure(GONE), "not_found");
  assert.equal(await failure(GONE, "scoreboard"), "not_found");
  assert.equal(await failure(ARENA), "not_found");
  assert.equal((await get(`/api/match/${ARENA}/scoreboard`)).body.data.scoreboard.totalPlayers, 3, "an arena has a result all the same");
  assert.equal(log.mock.callCount(), 0);
  assert.equal(await failure(REFUSED), "unavailable");
  assert.equal(await failure(CUT_OFF), "unavailable");
  assert.match(log.mock.calls[1].arguments[0], /replay of \S+903 failed: .* \(ECONNRESET: aborted\)$/, "with what broke underneath");
  assert.equal(await failure(DAMAGED, "analysis"), "error");
  assert.equal(log.mock.callCount(), 3);
  assert.match(log.mock.calls[2].arguments[0], /^\[MATCH\] analysis of \S+904 failed: SyntaxError: .* \| at /);
});

test("an odd address is refused before anything is asked of PUBG", async () => {
  for (const page of ["replay", "analysis", "scoreboard"]) {
    assert.equal((await get(`/api/match/${fresh()}/${page}?shard=nowhere`)).status, 422, page);
    for (const id of ["m", `${uuid(1)}0`, uuid(1).replace("4", "x"), `${uuid(1)}%0A`]) {
      assert.equal((await get(`/api/match/${id}/${page}`)).status, 422, `${page} of ${id}`);
    }
  }
  assert.deepEqual(calls, []);
});

test("a match too large for the worker ends the worker, not the API", async (t) => {
  t.mock.method(console, "log", () => {});
  __setWorker(() => new Worker(path.join(__dirname, "../modules/matchWorker.js"), { resourceLimits: { maxOldGenerationSizeMb: 12 } }));
  t.after(() => __setWorker(null));

  const [huge, waiting] = await Promise.all([
    get(`/api/match/${HUGE}/analysis?accountId=account.alice`),
    get(`/api/match/${fresh()}/replay?accountId=account.alice`),
  ]);
  assert.equal(huge.body.code, "unavailable");
  assert.equal(waiting.body.data?.format, 8, "whoever stood behind it gets an answer");
});

test("a visitor who leaves the line costs no download", async () => {
  let release;
  hold = new Promise((resolve) => { release = resolve; });
  const [running, left] = [fresh(), fresh()];
  const first = get(`/api/match/${running}/replay`);
  while (!downloads().length) await new Promise((resolve) => setTimeout(resolve, 5));

  const gone = new AbortController();
  const second = get(`/api/match/${left}/replay`, { signal: gone.signal }).catch((e) => e.name);
  while (!calls.includes(`record ${left}`)) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 20));
  gone.abort();
  assert.equal(await second, "AbortError");
  await new Promise((resolve) => setTimeout(resolve, 20));
  release();
  assert.equal((await first).body.data.format, 8);
  const next = fresh();
  await get(`/api/match/${next}/replay`);
  assert.deepEqual(downloads(), [`telemetry ${running}`, `telemetry ${next}`]);
});

test("a full line says so without being remembered, and leaves room for other visitors", { timeout: 20_000 }, async () => {
  let release;
  hold = new Promise((resolve) => { release = resolve; });
  const open = (visitor, page = "replay") => get(`/api/match/${fresh()}/${page}`, { headers: { "cf-connecting-ip": visitor } });
  const waiting = [open("203.0.113.1")];
  while (!downloads().length) await new Promise((resolve) => setTimeout(resolve, 5));

  // Of three at once two find a place, so the first answer is the refusal.
  const openThree = (visitor) => {
    const three = [open(visitor), open(visitor), open(visitor)];
    waiting.push(...three);
    return Promise.race(three);
  };
  const { status, cache, body } = await openThree("203.0.113.1");
  assert.deepEqual([status, cache, body.status, body.code], [503, "no-store", 503, "busy"]);
  assert.equal((await open("203.0.113.1", "analysis")).status, 503);
  const maps = await get("/api/player/heatmap/aggregate", {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.1" },
    body: JSON.stringify({ accountId: "account.alice", map: "Baltic_Main", matchIds: [fresh()] }),
  });
  assert.deepEqual([maps.status, maps.body.data.failed], [200, 1], "the maps say what is missing instead of \"no matches\"");

  assert.equal((await openThree("203.0.113.2")).status, 503);
  assert.equal((await open("203.0.113.3")).status, 503, "nobody waits behind four others");
  assert.equal((await open("203.0.113.3", "scoreboard")).status, 200, "what needs no telemetry does not wait");

  release();
  const answers = await Promise.all(waiting);
  assert.equal(answers.filter((answer) => answer.status === 200).length, 5);
});

test("the maps and the match pages share what one visitor may look up in a minute", async () => {
  const ask = async (visitor, url, body) => (await get(url, {
    headers: { "Content-Type": "application/json", "cf-connecting-ip": visitor },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  })).body;
  const maps = (visitor, matchIds) =>
    ask(visitor, "/api/player/heatmap/aggregate", { accountId: "account.stranger", map: "Baltic_Main", matchIds });
  const lists = Array.from({ length: CALLS_PER_CLIENT / 12 + 1 }, () => Array.from({ length: 12 }, fresh));
  const failed = [];
  for (const matchIds of lists) failed.push((await maps("203.0.113.8", matchIds)).data.failed);
  assert.deepEqual(failed, [...lists.slice(1).map(() => 0), 12]);
  for (const page of ["replay", "analysis", "scoreboard"]) {
    assert.equal((await ask("203.0.113.8", `/api/match/${fresh()}/${page}`)).code, "rate_limited", page);
  }
  assert.equal(calls.length, CALLS_PER_CLIENT);

  assert.ok((await ask("203.0.113.8", `/api/match/${lists[0][0]}/scoreboard`)).data, "a match that is known is not looked up");
  assert.equal((await maps("203.0.113.9", lists.at(-1))).data.failed, 0, "somebody else has a share of their own");
});

test("the maps read landings and kills, and say what could not be read", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(require("node:fs/promises"), "writeFile", async () => {});
  const ask = async (matchIds, accountId = "account.alice") => (await get("/api/player/heatmap/aggregate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ shard: "steam", accountId, map: "Baltic_Main", matchIds }),
  })).body;
  const { data } = await ask([fresh(), GONE, REFUSED]);
  assert.equal(data.failed, 2);
  assert.equal(data.mapMax, 8160);

  calls = [];
  assert.equal((await ask([fresh()], "account.stranger")).data.failed, 0, "that player was not in the match");
  assert.deepEqual(downloads(), []);
});
