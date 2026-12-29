const { aggregateKey, addMatchPoints } = require("./heatmapAggregate");
const { getMatchRecord, telemetryOf, playerIn } = require("./matchRecord");
const { matchAnswer } = require("./matchAnswers");
const { runMatchJob } = require("./matchJobs");
const { logMatchFailure } = require("./matchLog");
const { shardForMatch } = require("./pubgTelemetry");
const { readKill } = require("./killEvent");
const { readXY, eventTime, isFocalActor } = require("./telemetryUtils");

const MAX_MATCHES_PER_REQUEST = 12;

function extractHeatmapEvents(telemetry, { matchStartMs = 0, accountId = null, playerName = null } = {}) {
  const lowerName = typeof playerName === "string" && playerName.trim()
    ? playerName.trim().toLowerCase()
    : null;
  const accountKey = typeof accountId === "string" && accountId.trim() ? accountId.trim() : null;

  const events = [];
  const resolvedName = lowerName;
  let drop = null;

  for (const event of Array.isArray(telemetry) ? telemetry : []) {
    const type = event?._T;
    if (!type) continue;

    if (type === "LogParachuteLanding") {
      if (!isFocalActor(event.character, accountKey, resolvedName)) continue;
      const loc = readXY(event.character?.location);
      if (!loc) continue;
      // A player lands 1-5 times a match -- Taego's Comeback BR, redeploy
      // towers -- and the stream is not ordered, so the drop is the EARLIEST
      // landing, never the first index. Same rule as replay/landings.js. These
      // points are persisted into the 60-match aggregate, so one bad match
      // would pollute the landing heatmap for good.
      const time = eventTime(event, matchStartMs);
      if (drop && !(time < drop.time)) continue;
      drop = { type: "drop", x: loc.x, y: loc.y, time };
      continue;
    }

    if (type === "LogPlayerKillV2") {
      const killer = event.killer || (event.dmgInfo?.killerName ? { name: event.dmgInfo.killerName } : null);
      const finisher = event.finisher || null;
      const victim = event.victim || null;

      const meIsKiller =
        isFocalActor(killer, accountKey, resolvedName) ||
        isFocalActor(finisher, accountKey, resolvedName);
      const meIsVictim = isFocalActor(victim, accountKey, resolvedName);

      if (!meIsKiller && !meIsVictim) continue;

      const { causer: weapon, distance } = readKill(event);

      if (meIsKiller) {
        const loc = readXY(victim?.location);
        if (!loc) continue;
        events.push({
          type: "kill",
          x: loc.x,
          y: loc.y,
          time: eventTime(event, matchStartMs),
          victim: victim?.name || null,
          weapon,
          distance,
        });
      }

      if (meIsVictim) {
        const loc = readXY(victim?.location);
        if (!loc) continue;
        events.push({
          type: "death",
          x: loc.x,
          y: loc.y,
          time: eventTime(event, matchStartMs),
          killer: killer?.name || finisher?.name || null,
          weapon,
          distance,
        });
      }

      continue;
    }
  }

  // The drop is decided only once every landing has been seen, so it is joined
  // back in time order rather than appended at the end.
  if (drop) events.unshift(drop);

  return events;
}

// Where a player landed, killed and died, as the store and the map take it.
function heatPoints(telemetry, { createdAt } = {}, who = {}) {
  const points = { drop: [], kill: [], death: [] };
  for (const { type, x, y } of extractHeatmapEvents(telemetry, { matchStartMs: Date.parse(createdAt), ...who })) {
    points[type].push({ x, y });
  }
  return points;
}

async function getMatchPoints({ shard, matchId, accountId = null, playerName = null }, { signal = null, visitor = null } = {}) {
  const record = await getMatchRecord({ shard, matchId }, { visitor });
  const focal = playerIn(record, { accountId, playerName });
  if (!focal) return { rawMapName: record.attributes.mapName, points: null };
  const points = await matchAnswer(`points:${record.key}:${focal.accountId ?? focal.name}`, signal, (wanted) =>
    runMatchJob({ kind: "points", match: telemetryOf(record), focal }, { wanted, visitor }));
  return { rawMapName: record.attributes.mapName, points };
}

// Adds the points of these matches to the player's maps, and says how many of the
// matches could not be read.
async function warmHeatmapMatches({ shard, matchIds, accountId = null, playerName = null }, { signal = null, visitor = null, readOne = getMatchPoints, store = addMatchPoints } = {}) {
  const read = [];
  let failed = 0;
  for (const matchId of (Array.isArray(matchIds) ? matchIds : []).slice(0, MAX_MATCHES_PER_REQUEST)) {
    if (signal?.aborted) break;
    try {
      const { rawMapName, points } = await readOne({ shard, matchId, accountId, playerName }, { signal, visitor });
      const key = aggregateKey({ shard: shardForMatch(shard), accountId, playerName, rawMapName });
      if (rawMapName && points) read.push({ key, matchId, points });
    } catch (error) {
      failed += 1;
      logMatchFailure("heatmap", matchId, error);
    }
  }
  if (read.length) await store({ matches: read });
  return { failed };
}

module.exports = { extractHeatmapEvents, heatPoints, warmHeatmapMatches, shardForMatch };
