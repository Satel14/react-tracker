const { BoundedMap } = require("./boundedMap");
const { clientKey } = require("./clientKey");
const { isEmbedded } = require("./crossSite");

const MB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

// The hosting plan includes 5 GB of outgoing traffic a month and stops the whole
// service once they are used. Real visitors need a few megabytes a day.
const LIMITS = {
  perVisitor: 60 * MB,
  heavyTotal: 120 * MB,
  // Some 280 replays. Without it two addresses could use up what is there for all.
  heavyPerVisitor: 12 * MB,
  // Share cards on other sites, which load by themselves.
  embeddedTotal: 30 * MB,
};

// Files and long lists: what a script would fetch in a loop. Express takes an
// address in any case and with a slash at the end, so this does too.
const isHeavyPath = (path) => /^\/(match|leaderboard)\/|^\/player\/(heatmap\/|reports)|\/card\.png\/?$/i.test(path);

const REFUSAL = {
  status: 503,
  message: "Too much was downloaded today. Please try again tomorrow.",
  code: "daily_limit",
};
// How often one visitor is told so. A refusal with its headers is a kilobyte,
// and whoever still asks after that is not reading it.
const REFUSALS_IN_WORDS = 50;

function refuseBare(res, status) {
  for (const name of res.getHeaderNames()) res.removeHeader(name);
  res.statusCode = status;
  res.end();
}

function createEgressBudget(limits = {}) {
  const { perVisitor, heavyTotal, heavyPerVisitor, embeddedTotal } = { ...LIMITS, ...limits };
  const visitors = new BoundedMap(5000);
  let startedAt = Date.now();
  let sent;

  const startOver = () => {
    startedAt = Date.now();
    sent = { total: 0, heavy: 0, embedded: 0 };
    visitors.clear();
  };
  startOver();

  const renew = () => {
    if (Date.now() - startedAt >= DAY_MS) startOver();
  };

  const visitorOf = (req) => {
    const key = clientKey(req);
    if (!visitors.has(key)) visitors.set(key, { total: 0, heavy: 0, refused: 0 });
    return visitors.get(key);
  };

  // Heavy routes share one allowance on top, so that a crowd cannot do what a
  // single visitor may not. Player pages stay outside it.
  const limit = (req, res, next) => {
    renew();
    const visitor = visitorOf(req);
    const isHeavy = isHeavyPath(req.path.replace(/^\/api(?=\/)/i, ""));
    const share = isHeavy && (isEmbedded(req) ? "embedded" : "heavy");
    const isSpent =
      visitor.total >= perVisitor ||
      (share === "heavy" && (visitor.heavy >= heavyPerVisitor || sent.heavy >= heavyTotal)) ||
      (share === "embedded" && sent.embedded >= embeddedTotal);
    // The host's own check of the service names no visitor and must get through.
    if (isSpent && req.get("cf-connecting-ip")) {
      visitor.refused += 1;
      if (visitor.refused > REFUSALS_IN_WORDS) return refuseBare(res, 503);
      return res.status(503).set("Cache-Control", "no-store").json(REFUSAL);
    }

    const { socket } = req;
    const before = socket.bytesWritten;
    const counted = sent;
    res.once("close", () => {
      const bytes = Math.max(0, socket.bytesWritten - before);
      visitor.total += bytes;
      counted.total += bytes;
      if (share === "heavy") visitor.heavy += bytes;
      if (share) counted[share] += bytes;
    });
    return next();
  };

  const kb = (bytes) => Math.round(bytes / 1024);
  const report = () => {
    renew();
    return {
      hours: Math.round((Date.now() - startedAt) / 3600000),
      totalKb: kb(sent.total),
      heavyKb: kb(sent.heavy),
      heavyLimitKb: kb(heavyTotal),
      embeddedKb: kb(sent.embedded),
    };
  };

  return { limit, report };
}

module.exports = { LIMITS, createEgressBudget, isHeavyPath, refuseBare, egressBudget: createEgressBudget() };
