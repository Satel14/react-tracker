const LeaderboardController = require("../controllers/leaderboard");
const { asyncRoutes } = require("../modules/asyncRoute");
const { leaderboardLimiter } = require("../modules/apiRateLimiters");

module.exports = (app) => {
  const router = asyncRoutes(app);

  router.get(
    "/api/leaderboard/:platform/:gameMode",
    leaderboardLimiter,
    LeaderboardController.validate("getLeaderboard"),
    LeaderboardController.getLeaderboard
  );
  router.get(
    "/api/seasons/:platform",
    leaderboardLimiter,
    LeaderboardController.validate("getSeasons"),
    LeaderboardController.getSeasons
  );
};
