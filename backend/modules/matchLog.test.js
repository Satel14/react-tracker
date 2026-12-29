const { test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { logMatchFailure, rootCause } = require("./matchLog");

const failure = (details) => Object.assign(new Error("went wrong"), details);
const lines = () => console.log.mock.calls.map((call) => call.arguments[0]);
beforeEach(() => { mock.method(console, "log", () => {}); });
afterEach(() => { mock.restoreAll(); });

test("a failure nobody planned for leaves one line with the match and the stack", () => {
  logMatchFailure("replay", "m-1", new TypeError("x is not iterable"));
  assert.equal(lines().length, 1);
  assert.match(lines()[0], /^\[MATCH\] replay of m-1 failed: TypeError: x is not iterable \| at .*matchLog\.test\.js/);
  assert.equal(lines()[0].includes("\n"), false);
});

test("an outage is worth a line, everyday answers are not", () => {
  logMatchFailure("replay", "m-1", failure({ status: 502 }));
  logMatchFailure("replay", "m-1", failure({ unreachable: true }));
  assert.equal(lines().length, 2);
  for (const details of [{ status: 404 }, { status: 429 }, { status: 503, busy: true }, { abandoned: true }]) {
    logMatchFailure("replay", "m-1", failure(details));
  }
  assert.equal(lines().length, 2);
});

test("an outage says what broke underneath, however deep it sits", () => {
  const reset = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
  const terminated = new TypeError("terminated", { cause: reset });
  logMatchFailure("replay", "m-1", failure({ unreachable: true, cause: terminated }));
  logMatchFailure("replay", "m-1", failure({ unreachable: true, cause: rootCause(terminated) }));
  for (const line of lines()) assert.match(line, /failed: Error: went wrong \| .* \(ECONNRESET: read ECONNRESET\)$/);
  assert.equal(rootCause(new Error("alone")), null);
});

test("twenty visitors of one failed match are one line", () => {
  const shared = failure({});
  for (let i = 0; i < 20; i += 1) logMatchFailure("replay", "m-1", shared);
  assert.equal(lines().length, 1);
  logMatchFailure("replay", "m-1", "not even an error");
  logMatchFailure("replay", "m-1", undefined);
  assert.equal(lines().length, 3);
});
