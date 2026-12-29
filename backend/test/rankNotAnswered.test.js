// PUBG can answer for everything but the rank. What is made from such an answer
// and outlives it must not call the player unranked.
const { test, before, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createFakePubg } = require("./fixtures/fakePubg.cjs");

// Keeps the drawing as text instead of turning it into a picture.
let drawing;
const resvgPath = require.resolve("@resvg/resvg-js");
require.cache[resvgPath] = {
  id: resvgPath,
  filename: resvgPath,
  loaded: true,
  exports: {
    Resvg: class {
      constructor(svg) { drawing = svg; }
      render() { return { asPng: () => Buffer.from("png") }; }
    },
  },
};

const listed = [];
require("../modules/recentSearches").addRecentSearch = async (row) => { listed.push(row.rankLabel); };

const realFetch = globalThis.fetch;
const pubg = createFakePubg();
let server;
let base;

before(async () => {
  const app = express();
  app.use(express.json());
  require("../routes/player")(app);
  server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  base = `http://127.0.0.1:${server.address().port}/api/player`;
});
after(async () => {
  pubg.restore();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => {
  pubg.newDay();
  listed.length = 0;
});

// `line` is what a new card says beside the platform, or null for a kept one.
const askForCard = async () => {
  drawing = null;
  const res = await realFetch(`${base}/steam/${pubg.player.name}/card.png`);
  assert.equal(await res.text(), "png");
  return {
    line: drawing && /letter-spacing="3">\s*(STEAM[^<]*?)\s*</.exec(drawing)[1],
    maxAge: Number(/max-age=(\d+)/.exec(res.headers.get("cache-control"))[1]),
  };
};

const lookUp = async () => {
  const res = await realFetch(`${base}/rank`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ platform: "steam", gameId: pubg.player.name }),
  });
  return (await res.json()).data.data;
};

test("a card without the rank PUBG did not send says nothing about it, and gets it two minutes later", async () => {
  pubg.newPlayer();
  pubg.faults.ranked = 503;
  const { line, maxAge } = await askForCard();
  assert.equal(line, "STEAM");
  assert.ok(maxAge <= 120, `browsers keep it for ${maxAge} s`);

  pubg.faults = {};
  pubg.minutes(2);
  assert.equal((await askForCard()).line, "STEAM - Crystal 1 - 2,990 RP");
});

test("a card is not drawn again for every visitor", async () => {
  pubg.newPlayer();
  await askForCard();
  pubg.minutes(1);
  assert.equal((await askForCard()).line, null);
});

test("a player who has no rank is still called unranked", async () => {
  pubg.newPlayer();
  pubg.ranked = {};
  assert.equal((await askForCard()).line, "STEAM - Unranked");
});

test("the list of recent searches keeps the rank it has when PUBG did not send one", async () => {
  pubg.newPlayer();
  await lookUp();
  assert.deepEqual(listed, ["Crystal 1"]);

  pubg.minutes(7 * 60);
  pubg.faults.ranked = 503;
  assert.deepEqual((await lookUp()).unanswered, ["ranked"]);
  assert.deepEqual(listed, ["Crystal 1"]);

  pubg.faults = {};
  pubg.minutes(2);
  pubg.ranked = {};
  await lookUp();
  assert.deepEqual(listed, ["Crystal 1", null], "no rank is news, no answer is not");
});
