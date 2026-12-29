// Finished match answers, ready to send, and the builds in progress. A replay is
// some 600 KB and an analysis 100 KB, so what is kept is limited by size.
const ANSWER_BYTES = 24 * 1024 * 1024;
const SMALL = 1024;

const finished = new Map();
const building = new Map();
let keptBytes = 0;

function drop(key) {
  keptBytes -= finished.get(key)?.size ?? 0;
  finished.delete(key);
}

function keep(key, value) {
  const size = Math.max(SMALL, value?.bytes?.byteLength ?? 0);
  if (size > ANSWER_BYTES) return;
  drop(key);
  finished.set(key, { value, size });
  keptBytes += size;
  while (keptBytes > ANSWER_BYTES) drop(finished.keys().next().value);
}

// One build per key, however many ask for it. `build` receives a function that
// says whether anybody is still waiting: `signal` aborts when a visitor leaves.
async function matchAnswer(key, signal, build) {
  if (signal?.aborted) throw Object.assign(new Error("The visitor has left"), { abandoned: true });
  const known = finished.get(key);
  if (known) {
    finished.delete(key);
    finished.set(key, known);
    return known.value;
  }

  const entry = building.get(key) ?? { waiting: 0, answer: null };
  entry.waiting += 1;
  signal?.addEventListener("abort", () => { entry.waiting -= 1; }, { once: true });
  if (!entry.answer) {
    building.set(key, entry);
    entry.answer = (async () => build(() => entry.waiting > 0))()
      .then((value) => { keep(key, value); return value; })
      .finally(() => building.delete(key));
  }
  return entry.answer;
}

function __clearAnswers() {
  finished.clear();
  building.clear();
  keptBytes = 0;
}

const __answerStats = () => ({ keys: [...finished.keys()], bytes: keptBytes });

module.exports = { matchAnswer, ANSWER_BYTES, __clearAnswers, __answerStats };
