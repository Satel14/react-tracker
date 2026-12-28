const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

let thrown;
const fail = async () => { throw thrown; };

// The modules behind every handler, replaced before the controller loads.
const replace = (path, exports) => {
  const filename = require.resolve(path);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
};
replace("../modules/getPlayerRank", { parsePlayerRank: fail, getPlayerExtras: fail, resolvePlayerBatch: fail });
replace("../modules/getLiveSnapshot", { getLiveSnapshot: fail });
replace("../modules/getPlayerReports", { getPlayerReports: fail });
replace("../modules/recentSearches", { getRecentSearches: fail, addRecentSearch: async () => {} });
replace("../modules/getPlayerSteamNameByUrl", { getPlayerSteamNameByUrl: fail, isAllowedSteamUrl: () => true });
replace("../modules/locatePlayer", { locatePlayer: fail });
replace("../modules/pcLauncher", { checkPcLauncher: fail });
const controller = require("../controllers/player");

const HANDLERS = {
  getPlayerData: { platform: "steam", gameId: "Neo" },
  getPlayerExtras: { platform: "steam", gameId: "Neo" },
  resolvePlayers: { platform: "steam", gameIds: ["Neo"] },
  locatePlayer: { platform: "steam", gameId: "Neo" },
  checkPcLauncher: { platform: "steam", accountId: "account.x" },
  getPlayerSteamName: { text: "https://steamcommunity.com/id/neo" },
  getPlayerReports: { playerName: "Neo" },
  getLiveSnapshot: {},
  getRecentSearches: {},
};

const call = async (name) => {
  const res = {
    headers: {},
    set(key, value) { this.headers[key] = value; return this; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await controller[name]({ method: "POST", path: `/api/${name}`, body: HANDLERS[name] }, res);
  return res;
};

let logged;
beforeEach((t) => {
  logged = [];
  t.mock.method(console, "error", (...args) => logged.push(args.join(" ")));
});

test("every handler names the kind of its failure", async () => {
  const kinds = [
    [Object.assign(new Error("Player not found"), { status: 404 }), "not_found"],
    [Object.assign(new Error("Rate Limit Reached"), { status: 429 }), "rate_limited"],
    [Object.assign(new Error("PUBG did not answer."), { unreachable: true }), "unavailable"],
    [new Error("No stats found for this player"), "error"],
  ];
  for (const name of Object.keys(HANDLERS)) {
    for (const [error, code] of kinds) {
      thrown = error;
      const res = await call(name);
      assert.equal(res.code, 200, name);
      assert.deepEqual(res.body, { status: 200, message: error.message, code }, name);
      assert.doesNotMatch(String(res.headers["Cache-Control"]), /max-age=[1-9]/, `${name}: a failure must not be kept`);
    }
  }
});

test("a surprise reaches the log with its route, and an unknown player does not", async () => {
  for (const name of Object.keys(HANDLERS)) {
    logged = [];
    thrown = Object.assign(new Error("Player not found"), { status: 404 });
    await call(name);
    assert.deepEqual(logged, [], name);

    thrown = new TypeError("x is not iterable");
    await call(name);
    assert.equal(logged.length, 1, name);
    assert.match(logged[0], new RegExp(`/api/${name}`));
    assert.match(logged[0], /TypeError/);
  }
});

test("a visitor does not get to read about our code", async () => {
  thrown = new TypeError("Cannot read properties of undefined (reading 'attributes')");
  const res = await call("getPlayerData");
  assert.equal(res.body.code, "error");
  assert.doesNotMatch(res.body.message, /undefined|attributes/);
});
