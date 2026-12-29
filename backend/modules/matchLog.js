const { failureCode } = require("./failure");

const logged = new WeakSet();

// "fetch failed" helps nobody; what it wraps does. Null for an error without a cause.
function rootCause(error) {
  let cause = error?.cause;
  if (typeof cause === "string") return cause;
  while (cause?.cause) ({ cause } = cause);
  return cause ? [cause.code, cause.message].filter(Boolean).join(": ") : null;
}

// One line for a match that failed for a reason somebody should look at. Visitors
// who waited for the same match share the error, and it is written once.
function logMatchFailure(what, matchId, error) {
  if (error?.abandoned || !["error", "unavailable"].includes(failureCode(error))) return;
  if (error instanceof Object) {
    if (logged.has(error)) return;
    logged.add(error);
  }
  const where = String(error?.stack || error).split("\n").slice(0, 4).map((line) => line.trim()).join(" | ");
  const cause = rootCause(error);
  console.log(`[MATCH] ${what} of ${matchId} failed: ${where}${cause ? ` (${cause})` : ""}`);
}

module.exports = { logMatchFailure, rootCause };
