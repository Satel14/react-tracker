const PlayerController = require("../controllers/player");
const { asyncRoutes } = require("../modules/asyncRoute");
const { heatmapAggregateLimiter } = require("../modules/heatmapAggregateRateLimiter");
const { playerCardLimiter } = require("../modules/playerCardRateLimiter");
const { playerLocateLimiter, playerLauncherLimiter } = require("../modules/playerLocateRateLimiter");
const {
  rankLimiter,
  extrasLimiter,
  resolveLimiter,
  steamIdLimiter,
  reportsLimiter,
  replayLimiter,
  analysisLimiter,
  readLimiter,
  createApiLimiter,
} = require("../modules/apiRateLimiters");

const scoreboardLimiter = createApiLimiter({ limit: 60 });

module.exports = (app) => {
  const router = asyncRoutes(app);

  router.post(
    "/api/player/rank",
    rankLimiter,
    PlayerController.validate("getPlayerData"),
    PlayerController.getPlayerData
  );
  router.post(
    "/api/player/extras",
    extrasLimiter,
    PlayerController.validate("getPlayerExtras"),
    PlayerController.getPlayerExtras
  );
  router.post(
    "/api/player/resolve",
    resolveLimiter,
    PlayerController.validate("resolvePlayers"),
    PlayerController.resolvePlayers
  );
  router.post(
    "/api/player/locate",
    playerLocateLimiter,
    PlayerController.validate("locatePlayer"),
    PlayerController.locatePlayer
  );
  router.post(
    "/api/player/launcher",
    playerLauncherLimiter,
    PlayerController.validate("checkPcLauncher"),
    PlayerController.checkPcLauncher
  );
  router.post(
    "/api/player/steamid",
    steamIdLimiter,
    PlayerController.validate("getPlayerSteamName"),
    PlayerController.getPlayerSteamName
  );
  router.post(
    "/api/player/reports",
    reportsLimiter,
    PlayerController.validate("getPlayerReports"),
    PlayerController.getPlayerReports
  );
  router.get(
    "/api/player/live",
    readLimiter,
    PlayerController.getLiveSnapshot
  );
  router.get(
    "/api/player/recent",
    readLimiter,
    PlayerController.getRecentSearches
  );
  router.get(
    "/api/match/:matchId/replay",
    replayLimiter,
    PlayerController.validate("getMatchReplay"),
    PlayerController.getMatchReplay
  );
  router.get(
    "/api/match/:matchId/scoreboard",
    scoreboardLimiter,
    PlayerController.validate("getMatchScoreboard"),
    PlayerController.getMatchScoreboard
  );
  router.get(
    "/api/match/:matchId/analysis",
    analysisLimiter,
    PlayerController.validate("getMatchAnalysis"),
    PlayerController.getMatchAnalysis
  );
  router.post(
    "/api/player/heatmap/aggregate",
    heatmapAggregateLimiter,
    PlayerController.validate("getPlayerHeatmapAggregate"),
    PlayerController.getPlayerHeatmapAggregate
  );
  router.get(
    "/api/player/:platform/:gameId/card.png",
    playerCardLimiter,
    PlayerController.validate("getPlayerCard"),
    PlayerController.getPlayerCard
  );
};
