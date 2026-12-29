const { test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { logMatchFailure } = require("./matchLog");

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

test("twenty visitors of one failed match are one line", () => {
  const shared = failure({});
  for (let i = 0; i < 20; i += 1) logMatchFailure("replay", "m-1", shared);
  assert.equal(lines().length, 1);
  logMatchFailure("replay", "m-1", "not even an error");
  logMatchFailure("replay", "m-1", undefined);
  assert.equal(lines().length, 3);
});
