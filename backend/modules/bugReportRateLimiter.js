const { rateLimit } = require("express-rate-limit");
const { clientKey } = require("./clientKey");

const createBugReportLimiter = (options = {}) =>
  rateLimit({
    windowMs: options.windowMs ?? 60 * 60 * 1000,
    limit: options.limit ?? 5,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: clientKey,
    // A form turned away for a mistyped address does not count as an attempt.
    // Everything else does, even when the sender leaves before the answer, which
    // skipFailedRequests would forgive.
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode === 422,
    message: {
      status: 429,
      message: "Too many bug reports from this IP, please try again later.",
      code: "rate_limited",
    },
  });

const bugReportLimiter = createBugReportLimiter();

module.exports = { createBugReportLimiter, bugReportLimiter };
