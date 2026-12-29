// The census table's columns in insert order. The collector's insert and
// scripts/censusMigrate are both built from this list.

const text = (value) => value ?? null;
const number = (value) => (Number.isFinite(value) ? value : null);
const flag = (value) => (typeof value === "boolean" ? value : null);

const BASE_COLUMNS = [
  { name: "shard", type: "text", of: (row) => row.shard },
  { name: "season_id", type: "text", of: (row) => row.seasonId },
  { name: "window_date", type: "date", of: (row) => row.windowDate },
  { name: "match_id", type: "text", of: (row) => row.matchId },
  { name: "account_id", type: "text", of: (row) => row.accountId },
  { name: "tier", type: "text", of: (row) => text(row.tier) },
  { name: "sub_tier", type: "int", of: (row) => number(row.subTier) },
  { name: "rank_point", type: "int", of: (row) => number(row.rankPoint) },
  { name: "observed_at", type: "bigint", of: (row) => row.observedAt },
  { name: "game_mode", type: "text", of: (row) => text(row.gameMode) },
];

// Five of these are read by the window query. The rest are written and never
// selected: /samples serves only recent days, so a column not collected today
// can never be backfilled, while what Neon meters is transfer.
const MATCH_COLUMNS = [
  { name: "damage_dealt", type: "int", of: (row) => number(row.damageDealt) },
  { name: "kills", type: "int", of: (row) => number(row.kills) },
  { name: "time_survived", type: "int", of: (row) => number(row.timeSurvived) },
  { name: "win_place", type: "int", of: (row) => number(row.winPlace) },
  { name: "roster_count", type: "int", of: (row) => number(row.rosterCount) },
  { name: "headshot_kills", type: "int", of: (row) => number(row.headshotKills) },
  { name: "assists", type: "int", of: (row) => number(row.assists) },
  { name: "dbnos", type: "int", of: (row) => number(row.dbnos) },
  { name: "revives", type: "int", of: (row) => number(row.revives) },
  { name: "walk_distance", type: "int", of: (row) => number(row.walkDistance) },
  { name: "ride_distance", type: "int", of: (row) => number(row.rideDistance) },
  { name: "map_name", type: "text", of: (row) => text(row.mapName) },
  { name: "match_duration", type: "int", of: (row) => number(row.matchDuration) },
  { name: "tier_mode", type: "text", of: (row) => text(row.tierMode) },
  { name: "tier_mode_conflict", type: "boolean", of: (row) => flag(row.tierModeConflict) },
];

const COLUMNS = [...BASE_COLUMNS, ...MATCH_COLUMNS];

// One statement for the whole batch. ON CONFLICT keeps the account's first
// sighting of the day rather than churning the row for every lobby it turns up
// in -- a person who plays twenty games is one account, not twenty.
const insertSql = (columns) => `
  INSERT INTO tier_census_observations
    (${columns.map(({ name }) => name).join(", ")})
  SELECT * FROM UNNEST(
    ${columns.map(({ type }, i) => `$${i + 1}::${type}[]`).join(", ")}
  )
  ON CONFLICT (shard, season_id, window_date, account_id) DO NOTHING
`;

module.exports = { BASE_COLUMNS, MATCH_COLUMNS, COLUMNS, insertSql };
