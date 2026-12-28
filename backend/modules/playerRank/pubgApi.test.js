const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { createPubgApiClient } = require("./pubgApi");
const { withClient, CALLS_PER_CLIENT, __resetClientBudget } = require("./clientBudget");

const PLAYER = "https://api.pubg.com/shards/steam/players/account.x";
const MATCH = "https://api.pubg.com/shards/steam/matches/m1";
const SEASONS = "https://api.pubg.com/shards/steam/seasons";

const realFetch = globalThis.fetch;
let calls;
let answer;

beforeEach(() => {
  calls = 0;
  answer = () => ({ ok: true, status: 200, json: async () => ({ data: 1 }) });
  globalThis.fetch = async (url, options) => {
    calls += 1;
    return answer(url, options);
  };
  __resetClientBudget();
});
afterEach(() => { globalThis.fetch = realFetch; });

const client = (options = {}) => {
  const seen = { rateLimits: 0 };
  return { seen, ...createPubgApiClient({ apiKey: "k", onRateLimit: () => { seen.rateLimits += 1; }, ...options }) };
};
const refuse = (status) => { answer = () => ({ ok: false, status, statusText: `S${status}`, json: async () => ({}) }); };

test("a refusal carries its status, and only a 429 starts the pause", async () => {
  const { doRequest, seen } = client();
  for (const [status, message] of [[404, /not found/i], [401, /key/i], [503, /PUBG/]]) {
    refuse(status);
    await assert.rejects(doRequest(PLAYER), (e) => e.status === status && message.test(e.message));
  }
  assert.equal(seen.rateLimits, 0);

  refuse(429);
  await assert.rejects(doRequest(PLAYER), (e) => e.status === 429 && /Rate Limit/.test(e.message));
  assert.equal(seen.rateLimits, 1);
});

test("a silent PUBG is given up on instead of holding the page", async () => {
  let signal;
  answer = (_url, options) => {
    signal = options.signal;
    return new Promise((_resolve, reject) => { signal?.addEventListener("abort", () => reject(signal.reason)); });
  };
  const { doRequest } = client({ timeoutMs: 20 });
  await assert.rejects(doRequest(PLAYER), (e) => e.unreachable === true && /did not answer/.test(e.message));
  assert.equal(signal?.aborted, true);
});

test("a body that stops halfway counts as no answer too", async () => {
  answer = (_url, { signal }) => ({
    ok: true,
    status: 200,
    json: () => new Promise((_resolve, reject) => { signal.addEventListener("abort", () => reject(signal.reason)); }),
  });
  const { doRequest } = client({ timeoutMs: 20 });
  await assert.rejects(doRequest(PLAYER), (e) => e.unreachable === true);
});

test("our own lost connection is not described as the visitor's", async () => {
  answer = () => { throw new TypeError("fetch failed"); };
  const { doRequest } = client();
  await assert.rejects(doRequest(PLAYER), (e) => e.unreachable === true && !/fetch|network/i.test(e.message));
});

test("one visitor cannot spend the whole shared allowance", async () => {
  const { doRequest, seen } = client();
  await withClient("a", async () => {
    for (let i = 0; i < CALLS_PER_CLIENT; i += 1) await doRequest(PLAYER);
    await assert.rejects(doRequest(PLAYER), (e) => e.status === 429 && /Rate Limit/.test(e.message));
  });
  assert.equal(calls, CALLS_PER_CLIENT, "the refused call never left the server");
  assert.equal(seen.rateLimits, 0, "and it does not pause everybody else");
  await withClient("b", () => doRequest(PLAYER));
  await doRequest(PLAYER);
});

test("calls PUBG does not count are not charged to the visitor", async () => {
  const { doRequest } = client();
  await withClient("a", async () => {
    for (let i = 0; i < CALLS_PER_CLIENT + 5; i += 1) await doRequest(MATCH);
    await doRequest(SEASONS);
    for (let i = 0; i < CALLS_PER_CLIENT; i += 1) await doRequest(PLAYER);
  });
  assert.equal(calls, CALLS_PER_CLIENT * 2 + 6);
});

// After a 429 every further metered call prolongs the refusals for everybody.
test("during the pause after a rate limit nothing metered is sent", async () => {
  let paused = true;
  const { doRequest, seen } = client({ isPaused: () => paused });
  for (const url of [PLAYER, SEASONS]) {
    await assert.rejects(doRequest(url), (e) => e.status === 429 && /Rate Limit/.test(e.message));
  }
  assert.equal(calls, 0);
  assert.equal(seen.rateLimits, 0, "a call that was not sent does not extend the pause");

  await doRequest(MATCH);
  assert.equal(calls, 1, "match files are not metered");

  paused = false;
  await doRequest(PLAYER);
  assert.equal(calls, 2);
});

test("a refusal caused by the visitor's own share can be told from PUBG's", async () => {
  const { doRequest } = client();
  await withClient("a", async () => {
    for (let i = 0; i < CALLS_PER_CLIENT; i += 1) await doRequest(PLAYER);
    await assert.rejects(doRequest(PLAYER), (e) => e.ownShare === true);
  });
  refuse(429);
  await assert.rejects(doRequest(PLAYER), (e) => e.ownShare === undefined);
});
