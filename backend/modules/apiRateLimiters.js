const { rateLimit } = require("express-rate-limit");
const { clientKey } = require("./clientKey");

const createApiLimiter = ({ limit, windowMs = 60 * 1000 }) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: clientKey,
    message: { status: 429, message: "Rate limit reached. Please try again in a minute.", code: "rate_limited" },
  });

// Requests a minute from one visitor. What a visitor may cost PUBG is capped
// separately, in playerRank/clientBudget.js: most of these come from memory.
module.exports = {
  createApiLimiter,
  rankLimiter: createApiLimiter({ limit: 40 }),
  extrasLimiter: createApiLimiter({ limit: 40 }),
  resolveLimiter: createApiLimiter({ limit: 20 }),
  steamIdLimiter: createApiLimiter({ limit: 10 }),
  reportsLimiter: createApiLimiter({ limit: 40 }),
  replayLimiter: createApiLimiter({ limit: 30 }),
  analysisLimiter: createApiLimiter({ limit: 40 }),
  leaderboardLimiter: createApiLimiter({ limit: 40 }),
  readLimiter: createApiLimiter({ limit: 120 }),
};
