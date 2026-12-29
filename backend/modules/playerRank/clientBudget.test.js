const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { CALLS_PER_CLIENT, withClient, spendCall, __resetClientBudget } = require("./clientBudget");

beforeEach(() => __resetClientBudget());

const spend = (key, times) => withClient(key, () => Array.from({ length: times }, () => spendCall()));

test("the share is less than the whole key and renews every minute", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  assert.ok(CALLS_PER_CLIENT < 100);

  assert.ok(spend("a", CALLS_PER_CLIENT).every(Boolean));
  assert.deepEqual(spend("a", 1), [false]);
  assert.deepEqual(spend("b", 1), [true], "somebody else still has theirs");

  t.mock.timers.tick(59_999);
  assert.deepEqual(spend("a", 1), [false]);
  t.mock.timers.tick(1);
  assert.deepEqual(spend("a", 1), [true]);
});

test("work that nobody asked for is not counted", () => {
  for (let i = 0; i < CALLS_PER_CLIENT * 2; i += 1) assert.equal(spendCall(), true);
});
