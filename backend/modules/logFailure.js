const { failureCode } = require("./failure");

const EVERY_DAY = new Set(["not_found", "rate_limited", "busy"]);
const logged = new WeakSet();

const rootOf = (error) => (error.cause ? rootOf(error.cause) : error);

// A source that is down gets one line, a surprise its whole stack. Requests that
// shared a lookup fail with the same error, which is logged once.
function logFailure(where, error) {
  const code = failureCode(error);
  if (EVERY_DAY.has(code)) return;
  if (error && typeof error === "object") {
    if (logged.has(error)) return;
    logged.add(error);
  }

  if (code === "unavailable") {
    const root = rootOf(error);
    const reason = root === error ? "" : ` (${root.message || root.code})`;
    console.error(`[API] ${where}: ${error.message}${reason}`);
    return;
  }
  console.error(`[API] ${where}: ${error?.stack || error}`);
}

module.exports = { logFailure };
