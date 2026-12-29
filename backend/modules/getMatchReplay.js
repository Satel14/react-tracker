const { MAP_META, getMapMeta } = require("./mapMeta");
const { readXY, isFocalActor, buildMatchClock } = require("./telemetryUtils");
const { matchKey, getMatchRecord, telemetryOf, playerIn } = require("./matchRecord");
const { matchAnswer } = require("./matchAnswers");
const { runMatchJob, wakeWorker } = require("./matchJobs");
const { encodePositions } = require("./replay/positions");
const { extractFlight } = require("./replay/flight");
const { extractLandings } = require("./replay/landings");
const { extractKnocks } = require("./replay/knocks");
const { hasHealth, isReturn, followLives } = require("./replay/lives");
const { readKill } = require("./killEvent");
const { telemetryWeaponName } = require("./weaponMeta");
const { weaponIcon, weaponIconKey } = require("./replay/weaponIcon");
const { extractShots } = require("./replay/shots");
const { extractDamage } = require("./replay/damage");
const { extractPackages } = require("./replay/packages");
const { extractSpecialZones, extractPhases } = require("./replay/zones");
const { extractThrowables } = require("./replay/throwables");
const { readMatchContext } = require("./matchContext");

// Bumped whenever the wire shape changes, so a stale cached payload is detected
// rather than silently mis-decoded. 2 = delta-coded position columns.
// 6 = region and weather. 7 = thrown items. 8 = players who came back (`out`).
const REPLAY_FORMAT = 8;

// What a match starts from. The helicopters of Paramo fly in a group, so the drop
// has a time there but no one flight line, see replay/flight.js.
const START_AIRCRAFT = new Set(["DummyTransportAircraft_C", "TransportAircraft_Chimera_C"]);

// The map draws six vehicle shapes, and LogPlayerPosition names the vehicle it
// carries. Measured across 8 real matches, 54 distinct vehicleIds appear on
// position samples; these are the groupings worth telling apart at marker
// size. A car is 0, so anything unrecognised -- including whatever PUBG adds
// next patch -- rides as a car rather than as no vehicle at all.
const KIND = { CAR: 0, PLANE: 1, BALLOON: 2, BIKE: 3, TRUCK: 4, BOAT: 5 };

const BY_TYPE = {
  TransportAircraft: KIND.PLANE,
  EmergencyPickup: KIND.BALLOON,
  FloatingVehicle: KIND.BOAT,
};

// Matched against the vehicleId, most specific first.
const BY_ID = [
  [/^Boat_|^AquaRail|^BP_Airboat|^BP_PG117/i, KIND.BOAT],
  [/^BP_Motorbike|^BP_Bicycle|^BP_Snowbike|^BP_Dirtbike|^BP_Scooter|Panigale|RoadGlide/i, KIND.BIKE],
  [/^BP_PickupTruck|^BP_Van_|^BP_Porter|^BP_PicoBus|^BP_LootTruck|^BP_BRDM|^Uaz_/i, KIND.TRUCK],
  [/Aircraft/i, KIND.PLANE],
  [/EmergencyPickup/i, KIND.BALLOON],
];

function vehicleKind(vehicle) {
  const id = vehicle?.vehicleId;
  if (typeof id === "string") {
    for (const [pattern, kind] of BY_ID) if (pattern.test(id)) return kind;
  }
  return BY_TYPE[vehicle?.vehicleType] ?? KIND.CAR;
}

const addTo = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};

// The track of a player who died: nothing of the body, and an exact sample at both
// ends of every absence.
function trackOf(samples, { absences, death }) {
  const spans = absences.map(({ death: from, back }) => [from.t, back.t]);
  if (death) spans.push([death.t, Infinity]);
  const track = samples.filter((s) => !spans.some(([from, to]) => s.t >= from && s.t < to));

  for (const { back } of absences) {
    if (track.some((s) => s.t === back.t)) continue;
    const place = back.x === null ? track.find((s) => s.t > back.t) : back;
    if (place) track.push({ t: back.t, x: place.x, y: place.y, health: 100 });
  }
  for (const fall of [...absences.map((a) => a.death), ...(death ? [death] : [])]) {
    const place = fall.x === null ? track.findLast((s) => s.t < fall.t) : fall;
    if (place) track.push({ t: fall.t, x: place.x, y: place.y, health: 0 });
  }
  return track;
}

function lower(s) {
  return typeof s === "string" ? s.trim().toLowerCase() : null;
}

function parseReplayTelemetry(telemetry, { matchAttributes = {}, accountId = null, playerName = null } = {}) {
  const rawMapName = matchAttributes.mapName || "";
  const meta = getMapMeta(rawMapName);
  const duration = Number(matchAttributes.duration) || 0;
  const clock = buildMatchClock(telemetry);

  const roster = new Map();
  const positions = new Map();
  const deaths = new Map(); // accountId -> [{ t, x, y }]
  const returns = new Map(); // accountId -> [{ t, x, y }]
  const dropTime = new Map();
  const kills = [];
  const zones = [];

  const accountKey = typeof accountId === "string" && accountId.trim() ? accountId.trim() : null;
  const lowerName = lower(playerName);

  for (const ev of Array.isArray(telemetry) ? telemetry : []) {
    const type = ev?._T;

    if (type === "LogMatchStart") {
      for (const c of ev.characters || []) {
        const ch = c?.character || c;
        if (ch?.accountId && !roster.has(ch.accountId)) {
          roster.set(ch.accountId, { name: ch.name, teamId: ch.teamId });
        }
      }
      continue;
    }

    if (type === "LogPlayerPosition") {
      const ch = ev.character;
      if (!ch?.accountId) continue;
      if (Number(ev?.common?.isGame) < 0.1) continue;
      const xy = readXY(ch.location);
      if (!xy) continue;
      const t = clock.timeOf(ev);
      if (t === null) continue;
      if (!roster.has(ch.accountId)) roster.set(ch.accountId, { name: ch.name, teamId: ch.teamId });
      if (!positions.has(ch.accountId)) positions.set(ch.accountId, []);
      const arr = positions.get(ch.accountId);
      if (arr.length && arr[arr.length - 1].t === t) continue;
      // health rides on every position sample already, so it is free.
      arr.push({
        t,
        x: xy.x,
        y: xy.y,
        health: ch.health,
        isInVehicle: !!ch.isInVehicle,
        isDBNO: !!ch.isDBNO,
        vehicleKind: vehicleKind(ev.vehicle),
      });
      continue;
    }

    if (isReturn(ev || {})) {
      const id = ev.character?.accountId;
      const t = clock.timeOf(ev);
      if (!id || t === null) continue;
      // 0,0 is the log's way of not knowing a place.
      const xy = readXY(ev.character.location);
      const known = Boolean(xy && (xy.x || xy.y));
      addTo(returns, id, { t, x: known ? xy.x : null, y: known ? xy.y : null });
      continue;
    }

    if (type === "LogVehicleLeave") {
      if (!START_AIRCRAFT.has(ev?.vehicle?.vehicleId)) continue;
      const id = ev?.character?.accountId;
      const t = clock.timeOf(ev);
      if (!id || t === null) continue;
      const prev = dropTime.get(id);
      if (prev === undefined || t < prev) dropTime.set(id, t);
      if (!roster.has(id)) roster.set(id, { name: ev.character.name, teamId: ev.character.teamId });
      continue;
    }

    if (type === "LogPlayerKillV2") {
      const { killer, victim, causer, damageType, reason, distance } = readKill(ev);
      const t = clock.timeOf(ev);
      if (t === null) continue;
      const vxy = readXY(victim?.location);
      if (victim?.accountId) addTo(deaths, victim.accountId, { t, x: vxy?.x ?? null, y: vxy?.y ?? null });
      if (!vxy) continue;
      const kxy = readXY(killer?.location);
      kills.push({
        t,
        // Named here rather than on the client, which has no copy of the table. A
        // death the zone or a fall caused has no killer, and this names what did it.
        w: causer ? telemetryWeaponName(causer, damageType) : null,
        // Which silhouette the feed draws. Null for the zone and a fall,
        // where the game draws none either.
        wi: weaponIcon(causer, damageType),
        // The game's own icon for that exact gun. Null where PUBG has
        // none -- a removed gun, a vehicle, the zone -- and wi carries
        // the drawn class silhouette for those.
        wk: weaponIconKey(causer),
        dist: distance,
        r: reason,
        killer: killer?.name || null,
        victim: victim?.name || null,
        killerAccountId: killer?.accountId || null,
        victimAccountId: victim?.accountId || null,
        killerTeamId: killer?.teamId ?? null,
        victimTeamId: victim?.teamId ?? null,
        kx: kxy ? kxy.x : null,
        ky: kxy ? kxy.y : null,
        vx: vxy.x,
        vy: vxy.y,
      });
      continue;
    }

    if (type === "LogGameStatePeriodic") {
      const gs = ev.gameState || {};
      const t = clock.timeOf(ev);
      const blue = readXY(gs.safetyZonePosition);
      const br = Number(gs.safetyZoneRadius);
      if (t !== null && blue && Number.isFinite(br) && br > 0) {
        const white = readXY(gs.poisonGasWarningPosition);
        const wr = Number(gs.poisonGasWarningRadius);
        zones.push({
          t,
          bx: blue.x,
          by: blue.y,
          br: Math.round(br / 100),
          wx: white ? white.x : blue.x,
          wy: white ? white.y : blue.y,
          wr: Number.isFinite(wr) ? Math.round(wr / 100) : 0,
        });
      }
      continue;
    }
  }

  let focalAccountId = null;
  let focalTeamId = null;
  for (const [id, info] of roster) {
    if (isFocalActor({ accountId: id, name: info.name }, accountKey, lowerName)) {
      focalAccountId = id;
      focalTeamId = info.teamId ?? null;
      break;
    }
  }

  const players = [];
  const firstDeath = new Map();
  for (const [id, info] of roster) {
    const samples = (positions.get(id) || []).sort((a, b) => a.t - b.t);
    const lives = followLives(deaths.get(id) || [], [
      ...samples.filter((s) => hasHealth(s.health)).map((s) => ({ ...s, sampled: true })),
      ...(returns.get(id) || []),
    ]);
    const died = lives.absences[0]?.death ?? lives.death;
    if (died) firstDeath.set(id, died.t);
    const isFocal =
      (focalAccountId !== null && id === focalAccountId) ||
      (focalTeamId !== null && info.teamId === focalTeamId);
    players.push({
      name: info.name || id,
      accountId: id,
      teamId: info.teamId ?? null,
      isFocal: !!isFocal,
      // encodePositions sorts by t and drops duplicate timestamps itself.
      positions: encodePositions(trackOf(samples, lives)),
      dropTime: dropTime.has(id) ? dropTime.get(id) : null,
      landTime: null,
      deathTime: lives.death ? lives.death.t : null,
      out: lives.absences.length ? lives.absences.map(({ death, back }) => [death.t, back.t]) : undefined,
    });
  }
  kills.sort((a, b) => a.t - b.t);
  zones.sort((a, b) => a.t - b.t);

  let phase = 0;
  let prevWarning = null;
  for (const z of zones) {
    const hasWarning = z.wr > 0;
    if (hasWarning) {
      const moved =
        prevWarning === null ||
        Math.hypot(z.wx - prevWarning.wx, z.wy - prevWarning.wy) > 1 ||
        Math.abs(z.wr - prevWarning.wr) > 1;
      if (moved) phase += 1;
      prevWarning = { wx: z.wx, wy: z.wy, wr: z.wr };
    }
    z.phase = phase;
  }

  const { knocks, revives } = extractKnocks(telemetry, clock);
  // One landing per player, the drop. A landing after a death is a recall, and no
  // substitute when the first one is missing from the log.
  const landings = extractLandings(telemetry, clock).filter((l) => !(l.t > firstDeath.get(l.a)));
  // Between leaving the plane and touching down a player is under canopy, and
  // the map draws them differently.
  const landTime = new Map();
  for (const l of landings) if (!landTime.has(l.a)) landTime.set(l.a, l.t);
  const shots = extractShots(telemetry, clock);
  // Keyed by position in `players`, so the layer costs indices rather than
  // two forty-character account ids a row, and the client can read the
  // marker it has to fly the number off straight out of the same array.
  const playerIndex = new Map(players.map((p, i) => [p.accountId, i]));
  const damage = extractDamage(telemetry, clock, playerIndex);
  const packages = extractPackages(telemetry, clock);
  const specialZones = extractSpecialZones(telemetry, clock);
  const phases = extractPhases(telemetry, clock);
  const flight = extractFlight(telemetry, clock);
  const { throws, throwKinds } = extractThrowables(telemetry, clock);
  for (const p of players) p.landTime = landTime.has(p.accountId) ? landTime.get(p.accountId) : null;

  // `duration` is wall-clock seconds from the match record; the replay scrubber
  // needs the in-game span, which the two clocks make a different number.
  let endTime = 0;
  for (const p of players) {
    const t = p.positions.t;
    if (!t.length) continue;
    let last = 0;
    for (const d of t) last += d;
    if (last > endTime) endTime = last;
  }
  for (const list of [kills, zones]) {
    for (const item of list) if (item.t > endTime) endTime = item.t;
  }

  const { region, weather } = readMatchContext(telemetry);

  return {
    format: REPLAY_FORMAT,
    rawMapName,
    mapName: meta.displayName,
    mapMax: meta.mapMax,
    duration,
    endTime,
    createdAt: matchAttributes.createdAt || null,
    region,
    weather,
    focalAccountId,
    focalTeamId,
    totalPlayers: roster.size,
    totalTeams: new Set([...roster.values()].map((i) => i.teamId ?? "none")).size,
    players,
    kills,
    zones,
    flight,
    landings,
    knocks,
    revives,
    shots,
    damage,
    packages,
    specialZones,
    phases,
    throws,
    throwKinds,
  };
}

const FLAG = '"isFocal":false';

// The replay as it is sent, with nobody highlighted yet, so that one build serves
// every viewer. `flags` are the places of the players' isFocal values.
function packReplay(replay) {
  const shared = { ...replay };
  delete shared.focalAccountId;
  delete shared.focalTeamId;
  const bytes = new TextEncoder().encode(JSON.stringify(shared));
  const text = Buffer.from(bytes.buffer);
  const flags = [];
  for (let at = text.indexOf(FLAG); at >= 0; at = text.indexOf(FLAG, at + 1)) {
    flags.push(at + FLAG.length - "false".length);
  }
  return { bytes, flags, players: replay.players.map(({ accountId, name, teamId }) => ({ accountId, name, teamId })) };
}

// The JSON of a packed replay with one viewer's player and team highlighted.
function replayFor({ bytes, flags, players }, { accountId = null, playerName = null }) {
  const accountKey = accountId?.trim() || null;
  const lowerName = lower(playerName) || null;
  const focal = players.find((p) => isFocalActor(p, accountKey, lowerName)) ?? null;
  const team = focal?.teamId ?? null;

  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const head = JSON.stringify({ focalAccountId: focal?.accountId ?? null, focalTeamId: team });
  const parts = [Buffer.from(`${head.slice(0, -1)},`)];
  let from = 1;
  players.forEach((player, i) => {
    if (player !== focal && (team === null || player.teamId !== team)) return;
    parts.push(text.subarray(from, flags[i]), Buffer.from("true"));
    from = flags[i] + "false".length;
  });
  parts.push(text.subarray(from));
  return Buffer.concat(parts);
}

// An arcade arena has no map here: a dot in an empty square of eight kilometres.
const isArena = ({ mapName, matchType }) => matchType === "arcade" && !MAP_META[mapName];

async function getMatchReplay({ shard, matchId, accountId = null, playerName = null }, { signal = null, visitor = null } = {}) {
  if (!matchId) throw new Error("matchId is required");
  const who = { accountId, playerName };
  const packed = await matchAnswer(`replay:${REPLAY_FORMAT}:${matchKey({ shard, matchId })}`, signal, async (wanted) => {
    wakeWorker();
    const record = await getMatchRecord({ shard, matchId }, { visitor });
    if (isArena(record.attributes)) throw Object.assign(new Error("No replay for this mode"), { status: 404 });
    return runMatchJob({ kind: "replay", match: telemetryOf(record), focal: playerIn(record, who) }, { wanted, visitor });
  });
  return replayFor(packed, who);
}

module.exports = { getMatchReplay, parseReplayTelemetry, packReplay, replayFor };
