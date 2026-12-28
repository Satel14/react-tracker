const fs = require("fs");
const path = require("path");
const { getSeasonCatalog } = require("./getSeasonCatalog");
const { parseSeasonNumber, toSeasonLabel } = require("./playerRank/season");

const STEAM_PUBG_APP_ID = 578080;
const SEASON_DATES_PATH = path.join(__dirname, "..", "json", "season-dates.json");

const LIVE_CACHE_DURATION = 60 * 1000;
const LIVE_STALE_DURATION = 15 * 60 * 1000;
const SEASON_DATES_CACHE_DURATION = 60 * 1000;
const STEAM_TIMEOUT_MS = 8 * 1000;

let liveCache = null;
let inFlightSnapshot = null;
// The last answer of each source, on a clock of its own.
const lastReadings = { players: null, season: null };
let seasonDatesCache = {
  timestamp: 0,
  data: null,
};

function parseDateSafe(value) {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function parseSeasonEndDate() {
  const raw = process.env.PUBG_SEASON_END_AT || process.env.PUBG_SEASON_END_DATE || "";
  if (!raw || typeof raw !== "string") return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function readSeasonDatesConfig() {
  if (
    seasonDatesCache.data &&
    Date.now() - seasonDatesCache.timestamp < SEASON_DATES_CACHE_DURATION
  ) {
    return seasonDatesCache.data;
  }

  try {
    const raw = fs.readFileSync(SEASON_DATES_PATH, "utf8");
    const parsed = JSON.parse(raw);
    seasonDatesCache = {
      timestamp: Date.now(),
      data: parsed,
    };
    return parsed;
  } catch (e) {
    if (seasonDatesCache.data) {
      return seasonDatesCache.data;
    }
    return null;
  }
}

function getSeasonOverride(season) {
  const config = readSeasonDatesConfig();
  if (!config || typeof config !== "object") return null;

  const seasons = config?.seasons;
  if (!seasons || typeof seasons !== "object") return null;

  const byId = season?.id ? seasons[season.id] : null;
  const byNumber = Number.isFinite(season?.number) ? seasons[String(season.number)] : null;
  const override = byId || byNumber;
  if (!override || typeof override !== "object") return null;

  const startDate = parseDateSafe(override.startDate);
  let endDate = parseDateSafe(override.endDate);
  const cycleDaysRaw = override.cycleDays ?? config?.defaults?.cycleDays;
  const cycleDays = Number(cycleDaysRaw);

  if (!endDate && startDate && Number.isFinite(cycleDays) && cycleDays > 0) {
    endDate = new Date(startDate.getTime() + cycleDays * 24 * 60 * 60 * 1000);
  }

  return {
    startDate,
    endDate,
    cycleDays: Number.isFinite(cycleDays) ? cycleDays : null,
    note: typeof override.note === "string" ? override.note : null,
    isEstimated: Boolean(override.isEstimated || !override.endDate),
    source: override.source || "manual-json",
  };
}

function calculateDaysLeft(targetDate) {
  if (!(targetDate instanceof Date) || Number.isNaN(targetDate.getTime())) return null;
  const diff = targetDate.getTime() - Date.now();
  if (diff <= 0) return 0;
  return Math.ceil(diff / (24 * 60 * 60 * 1000));
}

async function fetchPlayersOnline() {
  const response = await fetch(
    `https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${STEAM_PUBG_APP_ID}`,
    { signal: AbortSignal.timeout(STEAM_TIMEOUT_MS) }
  );

  if (!response.ok) {
    throw new Error(`Steam API error: ${response.status}`);
  }

  const data = await response.json();
  const count = Number(data?.response?.player_count);
  if (!Number.isFinite(count)) {
    throw new Error("Steam API returned invalid player count");
  }

  return count;
}

async function fetchCurrentSeason() {
  const { currentSeasonId } = await getSeasonCatalog("steam");
  return {
    id: currentSeasonId,
    label: toSeasonLabel(currentSeasonId),
    number: parseSeasonNumber(currentSeasonId),
  };
}

// Steam and PUBG fail independently, and one refused answer is no reason to
// forget the number it gave a minute ago.
async function read(source, ask) {
  try {
    lastReadings[source] = { value: await ask(), at: Date.now() };
  } catch (error) {
    console.log(`[LIVE] ${source} unavailable: ${error.message}`);
  }
  const last = lastReadings[source];
  return last && Date.now() - last.at < LIVE_STALE_DURATION ? last.value : null;
}

async function buildLiveSnapshot() {
  const [playersOnline, currentSeason] = await Promise.all([
    read("players", fetchPlayersOnline),
    read("season", fetchCurrentSeason),
  ]);
  const season = currentSeason || { id: null, label: null, number: null };
  const seasonOverride = getSeasonOverride(season);
  const seasonEndDateFromEnv = parseSeasonEndDate();
  const seasonStartDate = seasonOverride?.startDate || null;
  const seasonEndDate = seasonEndDateFromEnv || seasonOverride?.endDate || null;
  const countdownSource = seasonEndDateFromEnv
    ? "env"
    : seasonOverride?.endDate
    ? seasonOverride.source
    : "unavailable";
  const isEstimated = countdownSource === "env" ? false : Boolean(seasonOverride?.isEstimated);

  return {
    updatedAt: new Date().toISOString(),
    playersOnline: {
      value: playersOnline,
      source: "steam",
    },
    season: {
      id: season.id,
      label: season.label,
      number: season.number,
      startDate: seasonStartDate ? seasonStartDate.toISOString() : null,
      endDate: seasonEndDate ? seasonEndDate.toISOString() : null,
      endsInDays: calculateDaysLeft(seasonEndDate),
      countdownSource,
      isEstimated,
      note: seasonOverride?.note || null,
    },
  };
}

module.exports.getLiveSnapshot = async () => {
  if (liveCache && Date.now() - liveCache.timestamp < LIVE_CACHE_DURATION) {
    return liveCache.data;
  }

  if (inFlightSnapshot) {
    return inFlightSnapshot;
  }

  inFlightSnapshot = (async () => {
    try {
      const data = await buildLiveSnapshot();
      liveCache = {
        timestamp: Date.now(),
        data,
      };
      return data;
    } finally {
      inFlightSnapshot = null;
    }
  })();

  return inFlightSnapshot;
};
