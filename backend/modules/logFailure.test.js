const { test } = require("node:test");
const assert = require("node:assert/strict");
const { logFailure } = require("./logFailure");

const failure = (message, details) => Object.assign(new Error(message), details);
const capture = (t) => {
  const mock = t.mock.method(console, "error", () => {});
  return () => mock.mock.calls.map((call) => call.arguments.join(" "));
};

test("what happens every day is not logged", (t) => {
  const lines = capture(t);
  for (const details of [{ status: 404 }, { status: 429 }, { status: 503, busy: true }]) {
    logFailure("POST /api/player/rank", failure("expected", details));
  }
  assert.deepEqual(lines(), []);
});

test("a surprise is logged once, with the route and the stack", (t) => {
  const lines = capture(t);
  const error = new TypeError("x is not iterable");
  logFailure("GET /api/player/live", error);
  logFailure("GET /api/player/live", error); // two visitors sharing one lookup

  assert.equal(lines().length, 1);
  assert.match(lines()[0], /GET \/api\/player\/live/);
  assert.match(lines()[0], /TypeError: x is not iterable\n\s+at /);
  assert.match(lines()[0], /logFailure\.test\.js/);
});

test("a source that is down is one line that says why", (t) => {
  const lines = capture(t);
  logFailure("POST /api/player/reports", failure("pubg.report did not answer", { unreachable: true, cause: new Error("getaddrinfo ENOTFOUND") }));
  logFailure("POST /api/player/reports", failure("PUBG Report API error: 503", { status: 503 }));

  assert.equal(lines().length, 2);
  assert.match(lines()[0], /reports.*pubg\.report did not answer.*ENOTFOUND/);
  assert.match(lines()[1], /503/);
  for (const line of lines()) assert.doesNotMatch(line, /\n/);
});

test("whatever was thrown is logged, even when it is not an error", (t) => {
  const lines = capture(t);
  for (const thrown of ["text", null, undefined]) logFailure("GET /x", thrown);
  assert.equal(lines().length, 3);
});
