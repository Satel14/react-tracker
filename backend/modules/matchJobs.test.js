const { test, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { runMatchJob, wakeWorker, startWorker, MAX_WAITING, MAX_PER_VISITOR, JOB_LIMIT_MS, IDLE_MS, __setWorker } = require("./matchJobs");
const { TELEMETRY_TIMEOUT_MS } = require("./pubgTelemetry");
const { failureCode } = require("./failure");

// The line and the life of the worker, with a worker that answers when told to.
class FakeWorker extends EventEmitter {
  constructor() {
    super();
    this.tasks = [];
    this.alive = true;
    this.holdsProcess = true;
  }
  postMessage(task) { this.tasks.push(task.match.matchId); }
  answer(result) { this.emit("message", { result }); }
  ref() { this.holdsProcess = true; }
  unref() { this.holdsProcess = false; }
  terminate() {
    this.alive = false;
    this.emit("exit", 1);
  }
}

let workers;
const current = () => workers.at(-1);
const ask = (matchId, asker) => runMatchJob({ kind: "replay", match: { matchId } }, asker);
const settle = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  mock.method(console, "log", () => {});
  mock.timers.enable({ apis: ["setTimeout"] });
  workers = [];
  __setWorker(() => {
    workers.push(new FakeWorker());
    return current();
  });
});
afterEach(() => {
  mock.timers.tick(JOB_LIMIT_MS + IDLE_MS);
  mock.timers.reset();
  mock.restoreAll();
  __setWorker(null);
});

test("matches are prepared one after another, in the order they were asked for", async () => {
  assert.equal(workers.length, 0, "no worker before there is work");
  const all = ["m1", "m2", "m3"].map((id) => ask(id));
  for (const id of ["m1", "m2", "m3"]) {
    assert.equal(current().tasks.at(-1), id);
    current().answer(`answer to ${id}`);
  }
  assert.deepEqual(await Promise.all(all), ["answer to m1", "answer to m2", "answer to m3"]);
  assert.equal(workers.length, 1);
});

test("a full line turns the next match away at once, and only until it moves", async () => {
  const accepted = Array.from({ length: MAX_WAITING + 1 }, (_, i) => ask(`m${i}`));
  await assert.rejects(ask("late"), (e) => failureCode(e) === "busy" && /try again/i.test(e.message));
  current().answer("done");
  const retried = ask("late");
  for (let i = 0; i <= MAX_WAITING; i += 1) current().answer("done");
  await Promise.all([...accepted, retried]);
  assert.equal(MAX_WAITING, 4, "even at nine seconds a match, the last one answers before the page gives up");
});

test("one visitor takes a part of the line, and only while it is waiting", async () => {
  const mine = { visitor: "a" };
  const accepted = [ask("m0", mine)];
  for (let i = 1; i <= MAX_PER_VISITOR; i += 1) accepted.push(ask(`m${i}`, mine));
  await assert.rejects(ask("one too many", mine), (e) => failureCode(e) === "busy");
  accepted.push(ask("another visitor", { visitor: "b" }), ask("nobody in particular"));

  current().answer("done");
  accepted.push(ask("retried", mine));
  for (let i = 0; i < accepted.length; i += 1) current().answer("done");
  await Promise.all(accepted);
  assert.ok(MAX_PER_VISITOR < MAX_WAITING, "there is always a place for somebody else");
});

test("a match that fails gives its place to the next one and keeps its details", async () => {
  const bad = ask("bad");
  const good = ask("good");
  current().emit("message", { error: { message: "Telemetry fetch failed: 500", status: 500, stack: "Error: x\n    at reader" } });
  await assert.rejects(bad, (e) => e.status === 500 && failureCode(e) === "unavailable" && /at reader/.test(e.stack));
  current().answer("fine");
  assert.equal(await good, "fine");
});

test("visitors who left give up their places, and do not cost a build", async () => {
  let here = true;
  const first = ask("m0");
  const left = Array.from({ length: MAX_WAITING }, (_, i) => ask(`left${i}`, { wanted: () => here }).catch((e) => e.message));
  here = false;
  const stayed = ask("stayed");
  current().answer("done");
  current().answer("done");
  await Promise.all([first, stayed]);
  assert.deepEqual(current().tasks, ["m0", "stayed"]);
  assert.match((await Promise.all(left))[0], /nobody/i);
});

test("a match already in preparation is finished even if the visitor left", async () => {
  let here = true;
  const only = ask("m1", { wanted: () => here });
  here = false;
  const other = ask("m2");
  current().answer("m1");
  current().answer("m2");
  assert.deepEqual(await Promise.all([only, other]), ["m1", "m2"]);
});

test("a crash answers whoever waited for that match, and the line goes on with a new worker", async () => {
  const crashed = ask("m1");
  const waiting = ask("m2");
  const lost = current();
  lost.emit("error", Object.assign(new Error("heap"), { code: "ERR_WORKER_OUT_OF_MEMORY" }));
  lost.emit("exit", 1);
  await assert.rejects(crashed, (e) => failureCode(e) === "unavailable");
  assert.equal(workers.length, 2);
  lost.answer("too late");
  current().answer("fine");
  assert.equal(await waiting, "fine");
  assert.equal(console.log.mock.callCount(), 1);
  assert.match(console.log.mock.calls[0].arguments[0], /replay of m1.*OUT_OF_MEMORY/);
});

test("a worker that just ends is a crash too", async () => {
  const waiting = ask("m1");
  current().emit("exit", 0);
  await assert.rejects(waiting, (e) => failureCode(e) === "unavailable");
});

test("a worker that never answers is replaced", async () => {
  const stuck = ask("m1");
  const waiting = ask("m2");
  const silent = current();
  mock.timers.tick(JOB_LIMIT_MS - 1);
  assert.equal(silent.alive, true);
  mock.timers.tick(1);
  assert.equal(silent.alive, false);
  await assert.rejects(stuck, (e) => failureCode(e) === "unavailable");
  current().answer("fine");
  assert.equal(await waiting, "fine");
  assert.equal(workers.length, 2);
  mock.timers.tick(JOB_LIMIT_MS);
  assert.equal(current().alive, true, "a finished job leaves no clock behind");
});

test("a slow download is given up on by the download, not by ending the worker", () => {
  assert.ok(JOB_LIMIT_MS >= TELEMETRY_TIMEOUT_MS + 10_000);
});

test("an idle worker lets the process end, and goes after a while", async () => {
  const first = ask("m1");
  assert.equal(current().holdsProcess, true);
  current().answer("done");
  await first;
  assert.equal(current().holdsProcess, false);

  mock.timers.tick(IDLE_MS - 1);
  const second = ask("m2");
  assert.equal(workers.length, 1, "still the same worker");
  assert.equal(current().holdsProcess, true);
  mock.timers.tick(10);
  assert.equal(current().alive, true, "nobody goes home in the middle of a match");
  current().answer("done");
  await second;

  mock.timers.tick(IDLE_MS);
  assert.equal(current().alive, false);
  const third = ask("m3");
  assert.equal(workers.length, 2);
  current().answer("done");
  await third;
  await settle();
  assert.equal(console.log.mock.callCount(), 0, "going home is no accident");
});

test("a worker woken early takes the first match, or goes home without one", async () => {
  wakeWorker();
  wakeWorker();
  assert.equal(workers.length, 1);
  assert.equal(current().holdsProcess, false);
  const first = ask("m1");
  current().answer("done");
  assert.equal(await first, "done");
  assert.equal(workers.length, 1);
  mock.timers.tick(IDLE_MS);
  assert.equal(current().alive, false);

  wakeWorker();
  mock.timers.tick(IDLE_MS);
  assert.equal(current().alive, false);
  __setWorker(() => { throw new Error("no threads left"); });
  assert.doesNotThrow(wakeWorker);
});

test("a worker that cannot start is an answer too", async () => {
  __setWorker(() => { throw new Error("no threads left"); });
  await assert.rejects(ask("m1"), (e) => failureCode(e) === "unavailable");
  assert.match(console.log.mock.calls[0].arguments[0], /no threads left/);
  __setWorker(() => { workers.push(new FakeWorker()); return current(); });
  const next = ask("m2");
  current().answer("fine");
  assert.equal(await next, "fine");
});

test("the worker's memory fits beside the main thread's 259 MB in a 512 MB container", async () => {
  const worker = startWorker();
  const { maxOldGenerationSizeMb, maxYoungGenerationSizeMb } = worker.resourceLimits;
  await worker.terminate();
  assert.ok(maxOldGenerationSizeMb >= 96, "a large match has to fit");
  assert.ok(maxOldGenerationSizeMb + maxYoungGenerationSizeMb <= 160);
});
