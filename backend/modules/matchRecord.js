const { BoundedMap } = require("./boundedMap");
const { getMapMeta } = require("./mapMeta");
const { shardForMatch, fetchPubgJson, fetchTelemetryHead, findTelemetryUrl } = require("./pubgTelemetry");
const { readRegionFromTelemetryHead } = require("./matchContext");
const { setRateLimited, matchRegionCache } = require("./playerRank/state");
const { withClient, spendCall } = require("./playerRank/clientBudget");
const { isFocalActor } = require("./telemetryUtils");

// The small record of a match: who played, how it ended, where the telemetry is.
// PUBG does not count it against the key, and a finished match does not change.
const records = new BoundedMap(100);
const inFlight = new Map();
// Matches PUBG does not know, and until when it is not asked about them again.
const unknown = new BoundedMap(500);
const UNKNOWN_MS = 10 * 60 * 1000;

const matchKey = ({ shard, matchId }) => `${shardForMatch(shard)}:${matchId}`;

// A share of its own, as large as the one for the calls PUBG does count. The maps of
// a profile take eight records and a match page one.
const mayAsk = (visitor) => visitor === null || withClient(`matches of ${visitor}`, spendCall);

function readTeams(matchPayload) {
  const included = Array.isArray(matchPayload?.included) ? matchPayload.included : [];

  const statsById = new Map();
  const rosters = [];
  for (const item of included) {
    if (item?.type === "participant") statsById.set(item.id, item.attributes?.stats || {});
    else if (item?.type === "roster") rosters.push(item);
  }

  const teams = rosters.map((roster) => {
    const rstats = roster.attributes?.stats || {};
    const players = (roster.relationships?.participants?.data || [])
      .map((ref) => statsById.get(ref?.id))
      .filter(Boolean)
      .map((s) => ({
        name: typeof s.name === "string" ? s.name : "Unknown",
        accountId: typeof s.playerId === "string" ? s.playerId : null,
        kills: Number(s.kills) || 0,
        damageDealt: Math.round(Number(s.damageDealt) || 0),
        assists: Number(s.assists) || 0,
        DBNOs: Number(s.DBNOs ?? s.dBNOs) || 0,
        headshotKills: Number(s.headshotKills) || 0,
        timeSurvived: Number(s.timeSurvived) || 0,
        deathType: typeof s.deathType === "string" ? s.deathType : null,
      }))
      .sort((a, b) => b.kills - a.kills || b.damageDealt - a.damageDealt);
    return {
      rank: Number(rstats.rank) || null,
      teamId: rstats.teamId ?? null,
      won: String(roster.attributes?.won) === "true",
      players,
    };
  });
  return teams.sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999));
}

// The player a request is about, as the match knows them, or null.
function playerIn({ teams }, { accountId = null, playerName = null }) {
  const accountKey = accountId?.trim() || null;
  const lowerName = playerName?.trim().toLowerCase() || null;
  for (const { teamId, players } of teams) {
    const found = players.find((p) => isFocalActor(p, accountKey, lowerName));
    if (found) return { accountId: found.accountId, name: found.name, teamId };
  }
  return null;
}

function scoreboardOf({ teams }, focal) {
  return {
    teams: teams.map((team) => ({
      ...team,
      players: team.players.map((p) => ({ ...p, isFocal: focal !== null && p.accountId === focal.accountId && p.name === focal.name })),
      isFocalTeam: focal !== null && focal.teamId !== null && team.teamId === focal.teamId,
    })),
    totalTeams: teams.length,
    totalPlayers: teams.reduce((n, team) => n + team.players.length, 0),
    focalAccountId: focal?.accountId ?? null,
    focalTeamId: focal?.teamId ?? null,
  };
}

const parseScoreboard = (matchPayload, who = {}) => {
  const teams = readTeams(matchPayload);
  return scoreboardOf({ teams }, playerIn({ teams }, who));
};

async function readRecord({ shard, matchId }) {
  let payload;
  try {
    payload = await fetchPubgJson(`https://api.pubg.com/shards/${shardForMatch(shard)}/matches/${encodeURIComponent(matchId)}`, true);
  } catch (e) {
    if (e.status === 429) setRateLimited();
    if (e.status === 404) unknown.set(matchKey({ shard, matchId }), Date.now() + UNKNOWN_MS);
    throw e;
  }
  const { mapName = "", matchType = null, duration, createdAt = null } = payload?.data?.attributes || {};
  return {
    key: matchKey({ shard, matchId }),
    matchId,
    attributes: { mapName, matchType, duration: Number(duration) || 0, createdAt },
    telemetryUrl: findTelemetryUrl(payload),
    teams: readTeams(payload),
  };
}

async function getMatchRecord({ shard, matchId }, { visitor = null } = {}) {
  if (!matchId) throw new Error("matchId is required");
  const key = matchKey({ shard, matchId });
  if (records.has(key)) return records.get(key);
  if (Date.now() < unknown.get(key)) throw Object.assign(new Error("Match not found"), { status: 404 });
  if (!inFlight.has(key)) {
    if (!mayAsk(visitor)) throw Object.assign(new Error("Rate Limit Reached"), { status: 429 });
    inFlight.set(key, readRecord({ shard, matchId })
      .then((record) => {
        if (record.teams.length) records.set(key, record);
        return record;
      })
      .finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
}

// What the worker needs to read the telemetry of a match.
function telemetryOf({ key, matchId, telemetryUrl, attributes }) {
  if (!telemetryUrl) throw new Error("Telemetry asset unavailable for this match");
  return { key, matchId, telemetryUrl, attributes };
}

// What every match answer starts with.
function matchHeader({ matchId, attributes, teams }, focal) {
  const { displayName, mapMax } = getMapMeta(attributes.mapName);
  return {
    matchId,
    rawMapName: attributes.mapName,
    mapName: displayName,
    mapMax,
    duration: attributes.duration,
    createdAt: attributes.createdAt,
    focalAccountId: focal?.accountId ?? null,
    focalTeamId: focal?.teamId ?? null,
    scoreboard: scoreboardOf({ teams }, focal),
  };
}

// Only the telemetry names the region, in its first lines. The match cards have
// usually read it before.
async function regionOf(record) {
  record.region ||= matchRegionCache.get(record.matchId);
  if (!record.region && record.telemetryUrl) {
    record.region = readRegionFromTelemetryHead(await fetchTelemetryHead(record.telemetryUrl));
  }
  return record.region || null;
}

async function getMatchScoreboard({ shard, matchId, accountId = null, playerName = null }, { visitor = null } = {}) {
  const record = await getMatchRecord({ shard, matchId }, { visitor });
  if (!record.teams.length) throw new Error("The match record holds no teams");
  return {
    ...matchHeader(record, playerIn(record, { accountId, playerName })),
    region: await regionOf(record),
  };
}

module.exports = { matchKey, getMatchRecord, getMatchScoreboard, telemetryOf, matchHeader, playerIn, parseScoreboard };
