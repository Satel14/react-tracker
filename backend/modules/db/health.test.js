const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const {
  recordDbError,
  recordDbOk,
  isDbFailing,
  getDbHealth,
  __resetDbHealth,
} = require("./health");

beforeEach(() => __resetDbHealth());

test("says nothing before any query has run", () => {
  assert.deepEqual(getDbHealth(), { status: "unknown" });
  assert.equal(isDbFailing(), false, "silence is not a failure");
});

test("reports a failure with its scope and kind", () => {
  recordDbError("recent-searches", "data transfer quota exceeded");
  assert.equal(isDbFailing(), true);
  const health = getDbHealth();
  assert.equal(health.status, "failing");
  assert.equal(health.scope, "recent-searches");
  assert.equal(health.error, "quota");
  assert.ok(Date.parse(health.at), "carries when it happened");
});

// The texts are what the installed driver, Neon and Postgres really say.
const KINDS = {
  quota: [
    "Your project has exceeded the data transfer quota. Upgrade your plan to increase limits.",
    "Your account or project has exceeded the compute time quota. Upgrade your plan to increase limits.",
  ],
  timeout: [
    "Connection terminated due to connection timeout",
    "timeout exceeded when trying to connect",
    "Query read timeout",
    "canceling statement due to statement timeout",
    "connect ETIMEDOUT 203.0.113.7:5432",
  ],
  unreachable: [
    "getaddrinfo ENOTFOUND ep-made-up-000000.eu-central-1.aws.neon.invalid",
    "connect ECONNREFUSED 203.0.113.7:5432",
    "read ECONNRESET",
    "Connection terminated unexpectedly",
    "terminating connection due to administrator command",
    "the database system is starting up",
    Object.assign(new AggregateError([], ""), { code: "ECONNREFUSED" }),
  ],
  auth: [
    'password authentication failed for user "made_up_owner"',
    Object.assign(new Error('role "made_up_owner" does not exist'), { code: "28000" }),
    'no pg_hba.conf entry for host "203.0.113.7", user "made_up_owner", database "db"',
    "permission denied for table recent_searches",
  ],
  other: ['relation "nowhere" does not exist', "Cannot use a pool after calling end on the pool", "", undefined],
};

test("names the kind of a failure", () => {
  for (const [kind, errors] of Object.entries(KINDS)) {
    for (const error of errors) {
      recordDbError("census", error);
      assert.equal(getDbHealth().error, kind, String(error?.message ?? error));
    }
  }
});

test("never says where the database is or who logs in", () => {
  for (const error of Object.values(KINDS).flat()) {
    recordDbError("census", error);
    assert.doesNotMatch(JSON.stringify(getDbHealth()), /made.up|neon|203\.0\.113/i);
  }
});

// A store that recovers has to be able to say so, or every fallback keyed on
// this would stay switched on for the life of the process.
test("a later success clears the failure", () => {
  recordDbError("census", "boom");
  recordDbOk("census");
  assert.equal(isDbFailing(), false);
  assert.equal(getDbHealth().status, "ok");
});

// Both of these run inside one millisecond, which is the point: ordering has to
// come from the counter, because comparing Date.now() would call a tie either
// way and this pair would pass by luck.
test("a failure after a success is a failure again", () => {
  recordDbOk("census");
  recordDbError("census", "boom");
  assert.equal(isDbFailing(), true);
  assert.ok(getDbHealth().lastOkAt, "and it still remembers when it last worked");
});

test("an error with no message still reads as a failure", () => {
  recordDbError("census", "");
  assert.equal(isDbFailing(), true);
  assert.equal(getDbHealth().error, "other");
});

// Four stores share this module, and each caller asks about its own. RP history
// writes fire and forget on every player lookup, so they are by far the likeliest
// to fail -- and one flag for all of them would make the census page answer
// no-store and rebuild ~12k rows for every visitor, which is the transfer
// blowout its six-hour cache exists to prevent.
test("a failure in one store does not condemn another", () => {
  recordDbError("rank-point-history", "connection terminated unexpectedly");
  recordDbOk("census");

  assert.equal(isDbFailing("census"), false);
  assert.equal(isDbFailing("rank-point-history"), true);
});

test("a store nobody has queried yet is not failing", () => {
  recordDbError("rank-point-history", "boom");

  assert.equal(isDbFailing("recent-searches"), false);
});

// /healthz asks about the process, not about one table: a store that is down
// while another is up is exactly the silent outage this module exists to catch.
test("asked about the process as a whole, any failing store counts", () => {
  recordDbError("rank-point-history", "quota");
  recordDbOk("census");

  assert.equal(isDbFailing(), true);
  const health = getDbHealth();
  assert.equal(health.status, "failing");
  assert.equal(health.scope, "rank-point-history");
  assert.equal(health.error, "quota");
});

test("every store healthy reads as ok", () => {
  recordDbOk("census");
  recordDbOk("recent-searches");

  assert.equal(isDbFailing(), false);
  assert.equal(getDbHealth().status, "ok");
});

test("a store recovers on its own without waiting for the others", () => {
  recordDbError("census", "boom");
  recordDbOk("recent-searches");
  assert.equal(isDbFailing(), true);

  recordDbOk("census");
  assert.equal(isDbFailing(), false);
  assert.equal(isDbFailing("census"), false);
});
