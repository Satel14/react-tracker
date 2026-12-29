const { mapLeaderboard } = require("./leaderboardMapper");
const { resolveRegion, LEADERBOARD_REGIONS, SEASON_SHARD } = require("./regions");
const { resolveShard } = require("../playerRank/platform");
const { logFailure } = require("../logFailure");

function createLeaderboardService({ doRequest, getSeasonCatalog, leaderboardCache, cacheDuration }) {
  const inFlight = new Map();

  // All board regions share the season list of PC accounts, consoles have theirs.
  async function getSeasons(platform = SEASON_SHARD) {
    return getSeasonCatalog(LEADERBOARD_REGIONS.includes(platform) ? SEASON_SHARD : resolveShard(platform));
  }

  // Everybody who asks for a board while it is on its way gets the same answer.
  function fetchBoard({ cacheKey, region, gameMode, seasonId }) {
    const pending = inFlight.get(cacheKey);
    if (pending) return pending;

    const url = `https://api.pubg.com/shards/${region}/leaderboards/${encodeURIComponent(seasonId)}/${gameMode}`;
    const request = Promise.resolve()
      .then(() => doRequest(url))
      .then((raw) => ({
        platform: region,
        gameMode,
        seasonId,
        fetchedAt: Date.now(),
        entries: mapLeaderboard(raw),
      }))
      .finally(() => inFlight.delete(cacheKey));

    inFlight.set(cacheKey, request);
    return request;
  }

  async function getLeaderboard({ platform, gameMode, seasonId }) {
    // `platform` here is a PUBG leaderboard region (pc-na, pc-eu, ...),
    // not an account shard; the official /leaderboards endpoint rejects steam/xbox/psn.
    const region = resolveRegion(platform);

    let targetSeasonId = seasonId || null;
    if (!targetSeasonId) {
      const catalog = await getSeasonCatalog(SEASON_SHARD);
      targetSeasonId = (catalog && catalog.currentSeasonId) || null;
    }
    if (!targetSeasonId) {
      throw new Error("No season available for leaderboard");
    }

    const cacheKey = `${region}:${gameMode}:${targetSeasonId}`;
    const cached = leaderboardCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < cacheDuration) {
      return cached.data;
    }

    let board = null;
    try {
      board = await fetchBoard({ cacheKey, region, gameMode, seasonId: targetSeasonId });
    } catch (error) {
      if (!cached) throw error;
      logFailure(`leaderboard ${cacheKey}`, error);
    }

    if (board?.entries.length) {
      leaderboardCache.set(cacheKey, { data: board, timestamp: board.fetchedAt });
      return board;
    }
    // Not kept: an empty board is more often a hiccup than a season nobody plays.
    if (board) console.log(`[LEADERBOARD] PUBG sent no rows for ${cacheKey}`);
    return cached ? { ...cached.data, stale: true } : board;
  }

  return { getLeaderboard, getSeasons };
}

module.exports = { createLeaderboardService };
