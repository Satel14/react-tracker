const { BoundedMap } = require("./boundedMap");
const { clientKey } = require("./clientKey");
const { refuseBare } = require("./egressBudget");

const WINDOW_MS = 10 * 1000;
const REQUESTS_PER_WINDOW = 150;

// No page comes near this. Whoever does gets an empty answer, on every address
// of the service: even refusals would use up the month's traffic in some hours.
function createFloodGuard({ windowMs = WINDOW_MS, limit = REQUESTS_PER_WINDOW } = {}) {
  const counts = new BoundedMap(5000);
  let startedAt = 0;
  return (req, res, next) => {
    // The host's own check of the service names no visitor and must get through.
    if (!req.get("cf-connecting-ip")) return next();

    const now = Date.now();
    if (now - startedAt >= windowMs) {
      startedAt = now;
      counts.clear();
    }
    const key = clientKey(req);
    const asked = (counts.get(key) || 0) + 1;
    counts.set(key, asked);
    return asked > limit ? refuseBare(res, 429) : next();
  };
}

module.exports = { createFloodGuard, REQUESTS_PER_WINDOW };
