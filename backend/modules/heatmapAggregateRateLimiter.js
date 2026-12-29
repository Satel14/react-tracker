const { rateLimit } = require("express-rate-limit");
const { clientKey } = require("./clientKey");

const createHeatmapAggregateLimiter = (options = {}) =>
  rateLimit({
    windowMs: options.windowMs ?? 60 * 1000,
    limit: options.limit ?? 10,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: clientKey,
    message: {
      status: 429,
      message: "Too many heatmap requests from this IP, please try again later.",
      code: "rate_limited",
    },
  });

const heatmapAggregateLimiter = createHeatmapAggregateLimiter();

module.exports = { createHeatmapAggregateLimiter, heatmapAggregateLimiter };
