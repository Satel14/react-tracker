const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const state = require("./state");
const { createParsePlayerRank } = require("./parsePlayerRank");

const SEASON = "division.bro.official.pc-2018-44";
const ACCOUNT = `account.${"c".repeat(32)}`;
const realFetch = globalThis.fetch;
let refuse;
let rankedCalls;

const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const no = (status) => ({ ok: false, status, statusText: `S${status}`, json: async () => ({}) });

beforeEach(() => {
  for (const cache of Object.values(state)) if (cache instanceof Map) cache.clear();
  refuse = {};
  rankedCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith("/seasons")) return ok({ data: [{ id: SEASON, attributes: { isCurrentSeason: true, isOffseason: false } }] });
    if (u.includes("filter[playerNames]") || u.endsWith(`/players/${ACCOUNT}`)) {
      const player = { id: ACCOUNT, attributes: { name: "Neo" }, relationships: { matches: { data: [] } } };
      return ok({ data: u.includes("filter") ? [player] : player });
    }
    if (u.endsWith("/lifetime")) return ok({ data: { attributes: { gameModeStats: { squad: { roundsPlayed: 10, wins: 1, kills: 20, losses: 9 } } } } });
    if (u.endsWith("/ranked")) {
      rankedCalls += 1;
      if (refuse.ranked) return no(refuse.ranked);
      return ok({ data: { attributes: { rankedGameModeStats: { squad: { currentTier: { tier: "Gold", subTier: "2" }, currentRankPoint: 2100, roundsPlayed: 30, wins: 3, kills: 40, deaths: 27 } } } } });
    }
    if (u.endsWith(`/seasons/${SEASON}`)) {
      if (refuse.season) return no(refuse.season);
      return ok({ data: { attributes: { gameModeStats: { squad: { roundsPlayed: 5, wins: 1, kills: 8, losses: 4 } } } } });
    }
    return no(404);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const rankOf = (payload) => payload.data.season?.rankedInfo?.tier ?? null;

test("a refused ranked request is not remembered as unranked", async () => {
  const { parsePlayerRank } = createParsePlayerRank({ pubgApiKey: "k", steamApiKey: "" });

  refuse = { ranked: 503 };
  assert.equal(rankOf(await parsePlayerRank("steam", "Neo", {})), null);
  refuse = {};
  assert.match(String(rankOf(await parsePlayerRank("steam", "Neo", {}))), /gold/i, "the next visitor gets the answer");
});

test("neither is a refused season request", async () => {
  const { parsePlayerRank } = createParsePlayerRank({ pubgApiKey: "k", steamApiKey: "" });

  refuse = { season: 500 };
  await parsePlayerRank("steam", "Neo", {});
  assert.equal(state.statsCache.size, 0);
  assert.equal(state.stalePlayerDataCache.size, 0);
});

test("PUBG saying there is nothing is an answer, and is kept", async () => {
  const { parsePlayerRank } = createParsePlayerRank({ pubgApiKey: "k", steamApiKey: "" });

  refuse = { ranked: 404 };
  await parsePlayerRank("steam", "Neo", {});
  assert.equal(state.statsCache.size, 1);
  const asked = rankedCalls;
  await parsePlayerRank("steam", "Neo", {});
  assert.equal(rankedCalls, asked, "served from memory");
});
