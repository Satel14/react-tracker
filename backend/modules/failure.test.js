const { test } = require("node:test");
const assert = require("node:assert/strict");
const { failureCode, failureBody, sendFailure } = require("./failure");

const error = (details) => Object.assign(new Error("text"), details);

test("every kind of failure has a word of its own", () => {
  const cases = [
    [{ status: 404 }, "not_found"],
    [{ status: 429 }, "rate_limited"],
    [{ status: 500 }, "unavailable"],
    [{ status: 502 }, "unavailable"],
    [{ status: 503 }, "unavailable"],
    [{ unreachable: true }, "unavailable"],
    [{ status: 503, busy: true }, "busy"],
    [{ status: 401 }, "error"],
    [{}, "error"],
  ];
  for (const [details, code] of cases) assert.equal(failureCode(error(details)), code, JSON.stringify(details));
  assert.equal(failureCode(undefined), "error");
});

test("the envelope keeps HTTP 200 inside and always has a message", () => {
  assert.deepEqual(failureBody(error({ status: 404 })), { status: 200, message: "text", code: "not_found" });
  assert.equal(typeof failureBody(null).message, "string");
  assert.doesNotMatch(failureBody(new TypeError("x is not iterable")).message, /iterable/, "our own bugs are not explained to a visitor");
});

test("only a passing shortage changes the HTTP status", () => {
  const answer = (details) => {
    const sent = {};
    sendFailure({ status(code) { sent.http = code; return this; }, json(body) { sent.body = body; } }, error(details));
    return sent;
  };
  assert.deepEqual(answer({ status: 404 }), { http: 200, body: { status: 200, message: "text", code: "not_found" } });
  assert.deepEqual(answer({ status: 503, busy: true }), { http: 503, body: { status: 503, message: "text", code: "busy" } });
});
