const { failureCode } = require("./failure");

const logged = new WeakSet();

// One line for a match that failed for a reason somebody should look at. Visitors
// who waited for the same match share the error, and it is written once.
function logMatchFailure(what, matchId, error) {
  if (error?.abandoned || !["error", "unavailable"].includes(failureCode(error))) return;
  if (error instanceof Object) {
    if (logged.has(error)) return;
    logged.add(error);
  }
  const where = String(error?.stack || error).split("\n").slice(0, 4).map((line) => line.trim()).join(" | ");
  console.log(`[MATCH] ${what} of ${matchId} failed: ${where}`);
}

module.exports = { logMatchFailure };
