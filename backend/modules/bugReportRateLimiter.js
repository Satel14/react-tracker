const { rateLimit } = require("express-rate-limit");
const { clientKey } = require("./clientKey");

const createBugReportLimiter = (options = {}) =>
  rateLimit({
    windowMs: options.windowMs ?? 60 * 60 * 1000,
    limit: options.limit ?? 5,
    standardHeaders: options.standardHeaders ?? true,
    legacyHeaders: false,
    keyGenerator: options.keyGenerator ?? clientKey,
    // A form turned away for a mistyped address does not count as an attempt.
    // Everything else does, even when the sender leaves before the answer, which
    // skipFailedRequests would forgive.
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode === 422,
    message: options.message ?? {
      status: 429,
      message: "Too many bug reports from this IP, please try again later.",
      code: "rate_limited",
    },
  });

const bugReportLimiter = createBugReportLimiter();

// The mail service takes 100 letters a day for the whole site, so senders who
// change their address must not use them all up.
const createDailyLimiter = (options = {}) =>
  createBugReportLimiter({
    windowMs: 24 * 60 * 60 * 1000,
    limit: 40,
    standardHeaders: false,
    keyGenerator: () => "everybody",
    message: { status: 429, message: "No more bug reports can be sent today.", code: "daily_limit" },
    ...options,
  });
const bugReportDailyLimiter = createDailyLimiter();

module.exports = { createBugReportLimiter, createDailyLimiter, bugReportLimiter, bugReportDailyLimiter };
