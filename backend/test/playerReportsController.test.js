const test = require("node:test");
const assert = require("node:assert/strict");
const controller = require("../controllers/player");
const { getPlayerReports } = require("../modules/getPlayerReports");

const accountId = "account." + "a".repeat(32);
const encounter = { MatchID: "match-1", AttackID: 1, Killer: "Neo", Victim: "Trinity", TimeEvent: "2026-09-15T12:00:00Z" };

function makeRes() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

test("reports reject an account-only request with an error body before contacting upstream", async (t) => {
  const upstream = t.mock.method(global, "fetch", async () => ({ ok: true, json: async () => [encounter] }));
  for (const playerName of [undefined, "   "]) {
    const res = makeRes();
    await controller.getPlayerReports({ body: { accountId, playerName } }, res);
    assert.equal(res.statusCode, 422);
    assert.equal(res.body.status, 422);
    assert.equal(typeof res.body.message, "string");
    assert.equal(res.body.data, undefined);
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test("the reports module rejects a missing name instead of filtering every upstream encounter out", async (t) => {
  const upstream = t.mock.method(global, "fetch", async () => ({ ok: true, json: async () => [encounter] }));
  await assert.rejects(getPlayerReports({ accountId }), /playerName is required/);
  await assert.rejects(getPlayerReports({ accountId, playerName: "   " }), /playerName is required/);
  assert.equal(upstream.mock.callCount(), 0);
});

test("reports with a player name still return classified encounters in the controller body", async (t) => {
  const upstream = t.mock.method(global, "fetch", async () => ({ ok: true, json: async () => [encounter] }));
  const res = makeRes();
  await controller.getPlayerReports({ body: { accountId, playerName: "Neo" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 200);
  assert.equal(res.body.data.summary.total, 1);
  assert.equal(res.body.data.summary.kills, 1);
  assert.equal(res.body.data.encounters[0].type, "kill");
  assert.equal(upstream.mock.callCount(), 1);
});

test("a failure of pubg.report is told apart from a player without encounters", async (t) => {
  t.mock.method(console, "error", () => {});
  const answers = [
    [async () => ({ ok: false, status: 503 }), "unavailable"],
    [async () => ({ ok: false, status: 429 }), "rate_limited"],
    [async () => { throw new TypeError("fetch failed"); }, "unavailable"],
    [async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }, "unavailable"],
    [async () => ({ ok: true, status: 200, json: async () => JSON.parse("<html>") }), "unavailable"],
  ];
  for (const [index, [answer, code]] of answers.entries()) {
    t.mock.method(global, "fetch", answer);
    const res = makeRes();
    await controller.getPlayerReports({ body: { accountId, playerName: `Down${index}` } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.code, code, `answer ${index}`);
    assert.equal(res.body.data, undefined);
    assert.doesNotMatch(res.body.message, /fetch|network|JSON/i, "not blamed on the visitor's connection");
  }
});

test("a player pubg.report has never seen has no encounters, which is an answer", async (t) => {
  t.mock.method(global, "fetch", async () => ({ ok: false, status: 404 }));
  const res = makeRes();
  await controller.getPlayerReports({ body: { accountId, playerName: "Unseen" } }, res);
  assert.equal(res.body.code, undefined);
  assert.deepEqual(res.body.data.encounters, []);
  await controller.getPlayerReports({ body: { playerName: "Unseen too" } }, res);
  assert.deepEqual(res.body.data.encounters, []);
});

test("without an id only the player of that very name is looked up", async (t) => {
  const asked = [];
  t.mock.method(global, "fetch", async (url) => {
    asked.push(String(url));
    return { ok: true, json: async () => (String(url).includes("/search/") ? [{ id: "account." + "c".repeat(32), nickname: "Neolithic" }] : [encounter]) };
  });
  const res = makeRes();
  await controller.getPlayerReports({ body: { playerName: "Neo" } }, res);
  assert.deepEqual(res.body.data.encounters, []);
  assert.equal(asked.length, 1, "nobody else's clips are asked for");
});

test("encounters under a former nickname stay in the list", async (t) => {
  const old = { ...encounter, AttackID: 2, Killer: "OldNeo" };
  const itself = { ...encounter, AttackID: 3, Killer: "Neo", Victim: "Neo" };
  t.mock.method(global, "fetch", async () => ({ ok: true, json: async () => [encounter, old, itself] }));
  const res = makeRes();
  await controller.getPlayerReports({ body: { accountId: "account." + "b".repeat(32), playerName: "Neo" } }, res);
  assert.deepEqual(res.body.data.encounters.map(({ type }) => type), ["kill", "other"]);
  assert.deepEqual([res.body.data.summary.total, res.body.data.summary.kills], [2, 1]);
});

test("only a real account id is sent on as one", async (t) => {
  const asked = [];
  t.mock.method(global, "fetch", async (url) => {
    asked.push(String(url));
    return { ok: true, json: async () => [] };
  });
  await getPlayerReports({ accountId: "account.../../search/x", playerName: "SomebodyElse" });
  assert.deepEqual(asked, ["https://api.pubg.report/search/SomebodyElse"]);
});
