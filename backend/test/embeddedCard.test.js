// A page on another site may show the card of a player somebody has already
// looked up here. It must not be able to start lookups, which cost PUBG calls.
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const SEASON = "division.bro.official.pc-2018-44";
const MODE = { kills: 10, wins: 1, losses: 9, roundsPlayed: 10, damageDealt: 2000 };
const realFetch = globalThis.fetch;
let server;
let base;
let asked;
let visitors = 0;

const answer = (path) => {
  if (path.endsWith("/players")) {
    return { data: [{ id: `account.${"e".repeat(32)}`, attributes: { name: "Known" }, relationships: { matches: { data: [] } } }] };
  }
  if (path.endsWith("/seasons")) return { data: [{ id: SEASON, attributes: { isCurrentSeason: true } }] };
  return { data: { attributes: { gameModeStats: { squad: MODE }, rankedGameModeStats: {} } } };
};

before(async () => {
  globalThis.fetch = async (url) => {
    const { pathname, searchParams } = new URL(url);
    asked.push(pathname);
    const name = searchParams.get("filter[playerNames]");
    if (name && name !== "Known") return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(answer(pathname)));
  };
  const app = express();
  app.use(require("helmet")());
  app.use(express.json());
  require("../routes")(app);
  server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  globalThis.fetch = realFetch;
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => { asked = []; });

const card = async (name, site, dest) => {
  visitors += 1; // the route allows each one ten cards a minute
  const res = await realFetch(`${base}/api/player/steam/${name}/card.png`, {
    headers: {
      "cf-connecting-ip": `203.0.113.${visitors}`,
      ...(site && { "Sec-Fetch-Site": site, "Sec-Fetch-Dest": dest }),
    },
  });
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
};

test("an unknown player's card is not looked up for another site's page", async () => {
  for (const dest of ["image", "iframe", "empty"]) {
    const res = await card("Stranger", "cross-site", dest);
    assert.equal(res.status, 404, dest);
    assert.equal(res.headers.get("cache-control"), "no-store", "the player may be known a minute later");
  }
  assert.deepEqual(asked, []);
});

test("everybody else still gets a lookup", async () => {
  for (const [site, dest] of [["cross-site", "document"], ["same-site", "image"], ["none", "document"], []]) {
    asked = [];
    await card(`Stranger-${site}-${dest}`, site, dest);
    assert.ok(asked.length > 0, `${site} ${dest}`);
  }
});

test("a player who was just looked up can be shown on any page", async (t) => {
  const lookup = await realFetch(`${base}/api/player/rank`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ platform: "steam", gameId: "Known", source: "refresh" }), // not for the list on disk
  });
  assert.equal((await lookup.json()).data.data.platformInfo.platformUserHandle, "Known");
  asked = [];

  const res = await card("Known", "cross-site", "image");
  assert.equal(res.status, 200);
  assert.deepEqual(asked, []);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.body.subarray(1, 4).toString(), "PNG");
  assert.equal(res.headers.get("cross-origin-resource-policy"), "cross-origin", "or a browser refuses to show it there");

  // Past the half hour in which the numbers count as fresh.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 40 * 60 * 1000 });
  assert.equal((await card("Known", "cross-site", "image")).status, 200);
  assert.deepEqual(asked, [], "an older card, but no new lookup");

  t.mock.timers.tick(6 * 60 * 1000);
  assert.equal((await card("Known", "none", "document")).status, 200);
  assert.ok(asked.length > 0, "opened by itself it brings new numbers");
});

test("only the picture itself may be used by other sites", async () => {
  assert.equal((await card("Stranger", "cross-site", "image")).headers.get("cross-origin-resource-policy"), "same-origin");
  const list = await realFetch(`${base}/api/player/recent`);
  assert.equal(list.headers.get("cross-origin-resource-policy"), "same-origin");
});
