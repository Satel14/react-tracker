const { BoundedMap } = require("./boundedMap");
const { clientKey } = require("./clientKey");

const MB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

// The hosting plan includes 5 GB of outgoing traffic a month and stops the whole
// service once they are used. Real visitors need a few megabytes a day.
const PER_VISITOR_BYTES = 60 * MB;
const HEAVY_TOTAL_BYTES = 120 * MB;

const REFUSAL = {
  status: 503,
  message: "Too much was downloaded today. Please try again later.",
  code: "busy",
};

function createEgressBudget({ perVisitor = PER_VISITOR_BYTES, heavyTotal = HEAVY_TOTAL_BYTES } = {}) {
  const visitors = new BoundedMap(5000);
  let startedAt = Date.now();
  let total = 0;
  let heavy = 0;

  const renew = () => {
    if (Date.now() - startedAt < DAY_MS) return;
    startedAt = Date.now();
    total = 0;
    heavy = 0;
    visitors.clear();
  };

  // `heavy` routes share one allowance on top, so that a crowd cannot do what a
  // single visitor may not. Player pages stay outside it.
  const limit = ({ heavy: isHeavy = false } = {}) => (req, res, next) => {
    renew();
    const key = clientKey(req);
    if ((visitors.get(key) || 0) >= perVisitor || (isHeavy && heavy >= heavyTotal)) {
      return res.status(503).json(REFUSAL);
    }

    const { socket } = req;
    const before = socket.bytesWritten;
    res.once("close", () => {
      const sent = Math.max(0, socket.bytesWritten - before);
      visitors.set(key, (visitors.get(key) || 0) + sent);
      total += sent;
      if (isHeavy) heavy += sent;
    });
    return next();
  };

  const report = () => {
    renew();
    return {
      hours: Math.round((Date.now() - startedAt) / 3600000),
      totalMb: Math.round(total / MB),
      heavyMb: Math.round(heavy / MB),
      heavyLimitMb: Math.round(heavyTotal / MB),
    };
  };

  return { limit, report };
}

module.exports = { createEgressBudget, egressBudget: createEgressBudget() };
