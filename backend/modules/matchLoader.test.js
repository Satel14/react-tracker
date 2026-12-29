const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const pubgTelemetry = require("./pubgTelemetry");
let downloads;
let answer;
pubgTelemetry.fetchTelemetryEvents = async (url, wanted) => {
  downloads.push({ url, ...wanted });
  return answer(url);
};
delete require.cache[require.resolve("./matchLoader")];
const { loadEvents, loadPointEvents, LOBBY_EVENTS, OWN_EVENTS, POINT_EVENTS } = require("./matchLoader");

let n = 0;
const match = (key) => ({ key, telemetryUrl: `https://cdn.example/${key}` });
let first;
let second;
beforeEach(() => {
  n += 1;
  first = match(`first-${n}`);
  second = match(`second-${n}`);
  downloads = [];
  answer = (url) => [{ _T: "LogMatchStart", url }];
});

test("the tabs of one match share a download", async () => {
  const events = await loadEvents(first, "account.me");
  assert.equal(await loadEvents(first, "account.me", { required: true }), events);
  assert.equal(await loadEvents(first, "account.other"), events, "the replay is about everybody");
  assert.equal(await loadEvents(first, null, { required: true }), events, "nobody in particular");
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].accountId, "account.me");
});

test("another player's own events need another download", async () => {
  await loadEvents(first, "account.me", { required: true });
  await loadEvents(first, "account.other", { required: true });
  assert.deepEqual(downloads.map((d) => d.accountId), ["account.me", "account.other"]);
});

test("one match is held at a time, and let go before the next is read", async () => {
  await loadEvents(first);
  answer = () => { throw new Error("no answer"); };
  await assert.rejects(loadEvents(second), /no answer/);
  answer = () => [{ _T: "LogMatchStart" }];
  await loadEvents(first);
  assert.equal(downloads.length, 3, "the first one is gone although the second never came");
});

test("heatmap points read two kinds of events and leave the open match alone", async () => {
  const open = await loadEvents(first, "account.me");
  await loadPointEvents(second);
  assert.deepEqual([...downloads[1].lobby], [...POINT_EVENTS]);
  assert.equal(downloads[1].own, undefined);
  assert.equal(await loadPointEvents(first), open);
  assert.equal(await loadEvents(first), open);
  assert.equal(downloads.length, 2);
});

test("a file with nothing in it is a failure, not an empty match", async () => {
  answer = () => [];
  await assert.rejects(loadEvents(first), /none of the events/);
  await assert.rejects(loadPointEvents(second), /none of the events/);
});

// A type missing from the lists would silently empty the part of a page that
// needs it: the parser sees no such events and reports none.
test("the lists name every event type the parsers ask for, and nothing else", () => {
  const files = [
    "getMatchReplay.js", "getMatchAnalysis.js", "getMatchHeatmap.js", "loadout.js", "environment.js",
    "matchContext.js", "telemetryUtils.js", "killEvent.js",
    ...fs.readdirSync(path.join(__dirname, "replay")).filter((f) => !f.endsWith(".test.js")).map((f) => `replay/${f}`),
  ];
  const asked = new Set(files.flatMap((f) => fs.readFileSync(path.join(__dirname, f), "utf8").match(/"Log[A-Z]\w+"/g) || []).map((s) => s.slice(1, -1)));
  assert.ok(asked.size > 25, `${asked.size} types found`);
  assert.deepEqual([...LOBBY_EVENTS, ...OWN_EVENTS].sort(), [...asked].sort());
  assert.deepEqual([...LOBBY_EVENTS].filter((type) => OWN_EVENTS.has(type)), []);
  for (const type of POINT_EVENTS) assert.ok(LOBBY_EVENTS.has(type), type);
});
