const { fetchTelemetryEvents } = require("./pubgTelemetry");

// What the parsers read, about the whole lobby and about the player of the page
// alone. matchLoader.test.js holds both lists against the parsers' source.
const LOBBY_EVENTS = new Set([
  "LogMatchDefinition",
  "LogMatchStart",
  "LogPhaseChange",
  "LogGameStatePeriodic",
  "LogSpecialZoneInCharacters",
  "LogPlayerPosition",
  "LogVehicleLeave",
  "LogParachuteLanding",
  "LogPlayerRedeploy",
  "LogPlayerTakeDamage",
  "LogPlayerMakeGroggy",
  "LogPlayerRevive",
  "LogPlayerKillV2",
  "LogPlayerUseThrowable",
  "LogCarePackageSpawn",
  "LogCarePackageLand",
  "LogItemPickupFromCarepackage",
]);
const OWN_EVENTS = new Set([
  "LogPlayerAttack",
  "LogHeal",
  "LogItemUse",
  "LogItemEquip",
  "LogItemUnequip",
  "LogItemAttach",
  "LogItemDetach",
  "LogItemPickup",
  "LogItemDrop",
  "LogItemPickupFromLootBox",
  "LogArmorDestroy",
  "LogVehicleDamage",
  "LogVaultStart",
  "LogObjectInteraction",
  "LogObjectDestroy",
]);
const POINT_EVENTS = new Set(["LogParachuteLanding", "LogPlayerKillV2"]);

// One match, the one somebody is looking at: about 20 MB once parsed.
let loaded = null;

async function read(url, wanted) {
  const events = await fetchTelemetryEvents(url, wanted);
  if (!events.length) throw new Error("The match file holds none of the events we read");
  return events;
}

// accountId is the player whose own events come along; `required` says that the
// caller cannot do without them.
async function loadEvents(match, accountId = null, { required = false } = {}) {
  const enough = loaded?.key === match.key && (!required || !accountId || loaded.accountId === accountId);
  if (!enough) {
    loaded = null;
    const events = await read(match.telemetryUrl, { lobby: LOBBY_EVENTS, own: OWN_EVENTS, accountId });
    loaded = { key: match.key, accountId, events };
  }
  return loaded.events;
}

// Does not push out the match somebody is looking at.
async function loadPointEvents(match) {
  if (loaded?.key === match.key) return loaded.events;
  return read(match.telemetryUrl, { lobby: POINT_EVENTS });
}

module.exports = { loadEvents, loadPointEvents, LOBBY_EVENTS, OWN_EVENTS, POINT_EVENTS };
