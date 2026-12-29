// What this process has done since it started, for a person who asks /healthz.
//
// Deliberately not a metrics backend: a deploy sets every count to zero, and
// what has to outlive one belongs in Postgres, whose transfer is metered. uptime
// stands beside the counts, because a count without its window says nothing.

const OUTCOMES = ["fresh", "cached", "stale", "coalesced"];

let rankLookups;
let incompleteLookups;
let rateLimit;
let rankPointReadings;

const tally = () => ({ count: 0, lastAt: 0 });

function __resetRuntimeStats() {
  rankLookups = { fresh: 0, cached: 0, stale: 0, coalesced: 0 };
  incompleteLookups = tally();
  rateLimit = tally();
  rankPointReadings = tally();
}

__resetRuntimeStats();

function bump(counter) {
  counter.count += 1;
  counter.lastAt = Date.now();
}

const report = (counter) => ({
  count: counter.count,
  lastAt: counter.lastAt ? new Date(counter.lastAt).toISOString() : null,
});

function recordRankLookup(outcome) {
  if (!OUTCOMES.includes(outcome)) return;
  rankLookups[outcome] += 1;
}

// A lookup PUBG answered only in part: refused, failing and silent alike.
function recordIncompleteLookup() {
  bump(incompleteLookups);
}

function recordRateLimit() {
  bump(rateLimit);
}

function recordRankPointReading() {
  bump(rankPointReadings);
}

function getRuntimeStats() {
  const total = OUTCOMES.reduce((sum, outcome) => sum + rankLookups[outcome], 0);

  return {
    rankLookups: {
      total,
      ...rankLookups,
      // The share answered without a full upstream fetch. Reported rather than
      // left to be divided by hand, and null rather than 0 when nothing has
      // been served: "no lookups yet" and "every lookup went upstream" are
      // opposite readings that must not share a number.
      //
      // Not "cost no PUBG request", which is what this was first called and is
      // not true: a warm statsCache hit still spends one ranked request to
      // record a rank-point reading, at most once a minute per player and
      // season. Those are counted separately as rankPointReadings, so the two
      // together say what the budget actually saw.
      servedFromCachePct: total
        ? Math.round(((total - rankLookups.fresh) / total) * 100)
        : null,
    },
    incompleteLookups: report(incompleteLookups),
    rateLimit: report(rateLimit),
    rankPointReadings: report(rankPointReadings),
  };
}

module.exports = {
  recordRankLookup,
  recordIncompleteLookup,
  recordRateLimit,
  recordRankPointReading,
  getRuntimeStats,
  __resetRuntimeStats,
};
