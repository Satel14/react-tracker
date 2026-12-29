const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const board = require("../modules/getLeaderboard");
let answer;
board.getLeaderboard = async () => answer();
board.getSeasons = async () => answer();
delete require.cache[require.resolve("../controllers/leaderboard")];
const registerRoutes = require("../routes/leaderboard");

let server;
let base;
let logged;
const realConsole = { error: console.error, log: console.log };

before(async () => {
  const app = express();
  registerRoutes(app);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  logged = [];
  const keep = (...args) => logged.push(args.join(" "));
  Object.assign(console, { error: keep, log: keep });
});
afterEach(() => Object.assign(console, realConsole));

const get = async (path) => {
  const response = await fetch(base + path);
  return { status: response.status, body: await response.json() };
};
const BOARD = "/api/leaderboard/pc-eu/squad-fpp";
const refusal = (message, details) => () => { throw Object.assign(new Error(message), details); };

test("a failure tells the page what kind it is", async () => {
  answer = refusal("Player not found", { status: 404 });
  const { status, body } = await get(BOARD);
  assert.equal(status, 200);
  assert.deepEqual(body, { status: 200, message: "Player not found", code: "not_found" });
});

test("the season list fails in the same envelope", async () => {
  answer = refusal("Rate Limit Reached", { status: 429 });
  assert.equal((await get("/api/seasons/pc-eu")).body.code, "rate_limited");
});

test("a failure nobody expects is logged once, with the place it came from", async () => {
  answer = () => { throw new TypeError("rows is not iterable"); };
  const { body } = await get(BOARD);
  assert.equal(body.code, "error");
  assert.equal(logged.length, 1, logged.join("\n"));
  assert.match(logged[0], /leaderboard\/pc-eu\/squad-fpp/);
  assert.match(logged[0], /rows is not iterable[\s\S]*leaderboardRoute\.test\.js/);
});

test("PUBG refusing or not answering is everyday business and leaves no stack", async () => {
  for (const details of [{ status: 404 }, { status: 429 }, { status: 503 }, { unreachable: true }]) {
    answer = refusal("refused", details);
    await get(BOARD);
    assert.ok(logged.every((line) => !/\n\s+at /.test(line)), logged.join("\n"));
  }
});

test("an unknown region is refused before anything is asked", async () => {
  let asked = false;
  answer = () => { asked = true; return {}; };
  assert.equal((await get("/api/seasons/nowhere")).status, 422);
  assert.equal((await get("/api/leaderboard/nowhere/squad")).status, 422);
  assert.equal(asked, false);
});
