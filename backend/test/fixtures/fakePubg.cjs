// PUBG as the player pipeline sees it: players, two seasons, their matches, a
// clock only the test moves, and faults per kind of request.
//
//   const pubg = createFakePubg();
//   beforeEach(() => pubg.newDay());
//   after(() => pubg.restore());
//   pubg.faults.ranked = 503;   // also "silence", { body } or (url) => any of them
const MIN = 60 * 1000;
const SEASON = "division.bro.official.pc-2018-44";
const LAST_SEASON = "division.bro.official.pc-2018-43";

const normalMode = (over = {}) => ({
  kills: 40, wins: 2, roundsPlayed: 27, damageDealt: 6000, top10s: 12, timeSurvived: 23000, headshotKills: 11,
  heals: 60, boosts: 44, revives: 9, assists: 10, dBNOs: 41, longestKill: 312, longestTimeSurvived: 1700, ...over,
});
const rankedMode = (over = {}) => ({
  currentTier: { tier: "Crystal", subTier: "1" }, bestTier: { tier: "Crystal", subTier: "1" },
  currentRankPoint: 2990, bestRankPoint: 2990, roundsPlayed: 100, avgRank: 7.5, top10Ratio: 0.6,
  assists: 30, wins: 5, kills: 150, deaths: 98, damageDealt: 25000, dBNOs: 160, ...over,
});

const KINDS = [
  ["search", /filter\[playerNames\]=/],
  ["mates", /filter\[playerIds\]=/],
  ["seasons", /\/shards\/[^/]+\/seasons$/],
  ["lifetime", /\/seasons\/lifetime$/],
  ["ranked", /\/ranked$/],
  ["season", /\/players\/[^/]+\/seasons\/[^/]+$/],
  ["survival", /survival_mastery$/],
  ["weapon", /weapon_mastery$/],
  ["match", /\/matches\//],
  ["profile", /\/players\/[^/?]+$/],
];
const kindOf = (url) => KINDS.find(([, pattern]) => pattern.test(url))?.[0] || "other";

const answer = (status, body = {}) => ({ ok: status < 400, status, statusText: `S${status}`, json: async () => body });

function createFakePubg() {
  const real = { fetch: globalThis.fetch, now: Date.now, log: console.log, error: console.error };
  const pubg = { MIN, SEASON, LAST_SEASON, normalMode, rankedMode, now: real.now(), faults: {}, asked: [], logged: [] };
  let players = 0;

  // Every test plays on a day of its own, so nothing cached or paused by the
  // one before is still in force.
  pubg.newDay = () => {
    pubg.now += 24 * 60 * MIN;
    pubg.faults = {};
    pubg.asked = [];
    pubg.logged = [];
    pubg.currentSeason = SEASON;
    pubg.normal = { "squad-fpp": normalMode() };
    pubg.ranked = { "squad-fpp": rankedMode() };
    pubg.player = null;
  };
  pubg.minutes = (count) => { pubg.now += count * MIN; };

  // A player nobody has asked about before, with so many ranked matches behind
  // him, the newest half an hour ago.
  pubg.newPlayer = (matches = 2) => {
    players += 1;
    const seed = String(players).padStart(4, "0");
    pubg.player = {
      name: `Player${seed}`,
      id: `account.${seed.repeat(8)}`,
      banType: "Innocent",
      matches: Array.from({ length: matches }, (_, i) => ({ id: `match-${seed}-${i}`, startedAt: pubg.now - (i + 2) * 30 * MIN })),
    };
    return pubg.player;
  };
  pubg.playMatch = (startedAt = pubg.now - 25 * MIN) => {
    const { matches, name } = pubg.player;
    matches.unshift({ id: `${name}-${matches.length}`, startedAt });
  };

  const record = ({ id, name, banType, matches }) => ({
    type: "player",
    id,
    attributes: { name, banType, clanId: "" },
    relationships: { matches: { data: matches.map((match) => ({ type: "match", id: match.id })) } },
  });
  const matchFile = ({ id, startedAt }) => ({
    data: {
      type: "match",
      id,
      attributes: { createdAt: new Date(startedAt).toISOString(), duration: 1200, mapName: "Baltic_Main", gameMode: "squad-fpp", matchType: "competitive", shardId: "steam" },
      relationships: { assets: { data: [] } },
    },
    included: [
      { type: "participant", id: "p0", attributes: { stats: { playerId: pubg.player.id, name: pubg.player.name, kills: 3, damageDealt: 300, winPlace: 4, timeSurvived: 1100, deathType: "byplayer" } } },
      { type: "roster", id: "r0", attributes: { stats: { rank: 4, teamId: 7 } }, relationships: { participants: { data: [{ id: "p0" }] } } },
    ],
  });

  const respond = (kind, url) => {
    const last = decodeURIComponent(url.split(/[/=]/).at(-1));
    switch (kind) {
      case "search": return last === pubg.player?.name ? { data: [record(pubg.player)] } : null;
      case "profile": return last === pubg.player?.id ? { data: record(pubg.player) } : null;
      case "seasons": return { data: [LAST_SEASON, SEASON].map((id) => ({ id, attributes: { isCurrentSeason: id === pubg.currentSeason, isOffseason: false } })) };
      case "lifetime":
      case "season": return { data: { attributes: { gameModeStats: pubg.normal } } };
      case "ranked": return { data: { attributes: { rankedGameModeStats: pubg.ranked } } };
      case "match": {
        const match = pubg.player.matches.find(({ id }) => id === last);
        return match ? matchFile(match) : null;
      }
      case "survival": return { data: { attributes: { level: 10 } } };
      case "weapon": return { data: { attributes: { weaponSummaries: {} } } };
      default: return null;
    }
  };

  globalThis.fetch = async (input) => {
    const url = String(input);
    const kind = kindOf(url);
    pubg.asked.push(kind);
    const configured = pubg.faults[kind] ?? pubg.faults.all;
    const fault = typeof configured === "function" ? await configured(url) : configured;
    if (fault === "silence") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    if (fault?.body) return answer(200, fault.body);
    if (fault) return answer(fault);
    const body = respond(kind, url);
    return body ? answer(200, body) : answer(404);
  };
  Date.now = () => pubg.now;
  console.log = (...args) => pubg.logged.push(args.join(" "));
  console.error = (...args) => pubg.logged.push(args.join(" "));

  pubg.count = (...kinds) => pubg.asked.filter((kind) => kinds.includes(kind)).length;
  // Lets pending work go on until the condition holds. Gives up instead of
  // hanging the whole run when it never does.
  pubg.until = async (condition) => {
    for (let turn = 0; turn < 1000; turn += 1) {
      if (condition()) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error("waited for something that never happened");
  };
  pubg.restore = () => {
    globalThis.fetch = real.fetch;
    Date.now = real.now;
    Object.assign(console, { log: real.log, error: real.error });
  };
  pubg.newDay();
  return pubg;
}

module.exports = { createFakePubg };
