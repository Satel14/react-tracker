const path = require("node:path");
const { Worker } = require("node:worker_threads");

const WORKER_FILE = path.join(__dirname, "matchWorker.js");
// Node gives the main thread 259 MB of a 512 MB container. A match takes 20-30 MB
// here, and one far beyond that ends the worker instead of the whole API.
const WORKER_LIMITS = { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 24 };
// The page gives up after 45 s: a longer line would only be work for nobody.
const MAX_WAITING = 4;
// Somebody who opens match after match leaves room for the others.
const MAX_PER_VISITOR = 2;
// A download gives up after 30 s, so whoever is silent for much longer is stuck.
const JOB_LIMIT_MS = 45 * 1000;
// How long the tabs of the last match open without another download.
const IDLE_MS = 5 * 60 * 1000;

const startWorker = () => new Worker(WORKER_FILE, { resourceLimits: WORKER_LIMITS });
let createWorker = startWorker;

let worker = null;
let running = null;
let line = [];
let idleTimer = null;

const failure = (message, details) => Object.assign(new Error(message), details);

function finish({ result, error }) {
  const job = running;
  if (!job) return;
  running = null;
  clearTimeout(job.timer);
  if (error) {
    const { message, ...details } = error;
    job.reject(failure(message, details));
  } else job.resolve(result);
  next();
}

// Crashed, out of memory or stuck. Whoever waited for this match is told, and the
// line goes on with a new worker.
function lose(lost, reason) {
  if (lost !== worker) return;
  worker = null;
  const job = running;
  running = null;
  console.log(`[MATCH] worker lost ${job ? `on ${job.task.kind} of ${job.task.match.matchId}` : "while idle"}: ${reason}`);
  if (job) {
    clearTimeout(job.timer);
    job.reject(failure("This match could not be prepared. Please try again in a minute.", { status: 503 }));
  }
  next();
}

function hire() {
  const hired = createWorker();
  hired.on("message", (answer) => { if (hired === worker) finish(answer); });
  hired.on("error", (error) => lose(hired, error.code || error.stack || error.message));
  hired.on("exit", (code) => lose(hired, `exit code ${code}`));
  return hired;
}

function rest() {
  if (!worker) return;
  worker.unref();
  idleTimer = setTimeout(dismiss, IDLE_MS);
  idleTimer.unref();
}

function dismiss() {
  clearTimeout(idleTimer);
  const idle = worker;
  worker = null;
  idle?.terminate();
}

// Whoever left before their turn gives up the place.
function dropAbandoned() {
  const left = line.filter((job) => !job.wanted());
  line = line.filter((job) => job.wanted());
  for (const job of left) job.reject(failure("Nobody is waiting for this match any more", { abandoned: true }));
}

function next() {
  if (running) return;
  dropAbandoned();
  clearTimeout(idleTimer);
  running = line.shift() ?? null;
  if (!running) return rest();
  try {
    worker ??= hire();
  } catch (error) {
    return lose(worker, error.message);
  }
  worker.ref();
  const busy = worker;
  running.timer = setTimeout(() => {
    lose(busy, `no answer in ${JOB_LIMIT_MS / 1000} s`);
    busy.terminate();
  }, JOB_LIMIT_MS);
  worker.postMessage(running.task);
}

// Starting the thread takes half a second on a tenth of a CPU, which fits into the
// wait for the match record.
function wakeWorker() {
  if (worker) return;
  try {
    worker = hire();
  } catch {
    return; // the job itself will say so
  }
  rest();
}

const isFull = (visitor) =>
  line.length >= MAX_WAITING ||
  (visitor !== null && line.filter((job) => job.visitor === visitor).length >= MAX_PER_VISITOR);

// task: { kind, match, focal }, see matchWorker.js. `wanted` tells whether
// somebody still waits for the answer, `visitor` who asked for it first.
function runMatchJob(task, { wanted = () => true, visitor = null } = {}) {
  return new Promise((resolve, reject) => {
    dropAbandoned();
    if (running && isFull(visitor)) {
      reject(failure("Too many matches are being prepared right now. Please try again in a minute.", { status: 503, busy: true }));
      return;
    }
    line.push({ task, wanted, visitor, resolve, reject });
    next();
  });
}

function __setWorker(factory) {
  createWorker = factory || startWorker;
  dismiss();
}

module.exports = { runMatchJob, wakeWorker, MAX_WAITING, MAX_PER_VISITOR, JOB_LIMIT_MS, IDLE_MS, WORKER_LIMITS, __setWorker };
