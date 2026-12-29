const store = require("./pgStore");
const { readRankedSnapshot, applyReading } = require("./reading");
const { attributeRankPoints } = require("./attribute");
const { recordRankPointReading } = require("../runtimeStats");
const { BoundedMap } = require("../boundedMap");

const READ_TIMEOUT_MS = 3000;
// A series is at most 100 short rows, some 10 KB.
const SERIES_IN_MEMORY = 200;

function withTimeout(promise, ms) {
  let timer = null;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function createRankPointHistoryService({
  store: historyStore = store,
  now = Date.now,
  readTimeoutMs = READ_TIMEOUT_MS,
  seriesInMemory = SERIES_IN_MEMORY,
} = {}) {
  const remembered = new BoundedMap(seriesInMemory);

  // The player's series as Postgres holds it, read from there once: this process
  // is the only writer, so afterwards the copy follows the writes.
  function hold(id, key) {
    if (remembered.has(id)) return remembered.get(id);

    const held = Promise.resolve()
      .then(() => historyStore.loadSeries(key))
      .then((series) => ({ series, rowId: series.at(-1)?.id ?? null, lastWrite: Promise.resolve() }));
    remembered.set(id, held);
    held.catch(() => remembered.delete(id));
    return held;
  }

  // Not awaited by the caller: the response must not wait on, or fail with, the
  // write. In a row, because a repeat has to know the id of the row it repeats.
  function write({ id, key, held, reading, latest, capturedAt }) {
    held.lastWrite = held.lastWrite.then(async () => {
      try {
        const result = await historyStore.recordReading(key, reading, {
          latest: latest && { ...latest, id: held.rowId },
          now: capturedAt,
        });
        if (!result?.error) {
          recordRankPointReading();
          if (result?.changed) held.rowId = result.id ?? null;
          if (held.rowId !== null) return;
        }
      } catch (e) {
        console.log(`[RP] snapshot write rejected for ${key.accountId}: ${e.message}`);
      }
      // Memory and Postgres may disagree now, so the next reading starts from there.
      held.rowId = null;
      remembered.delete(id);
    });
  }

  async function annotate({ shard, accountId, seasonId, rankedGameModeStats, rankedInfo, matches }) {
    if (!historyStore || !historyStore.isConfigured()) return matches;

    const reading = readRankedSnapshot(rankedGameModeStats, rankedInfo);
    if (!reading) return matches;

    const key = { shard, accountId, seasonId };
    const id = `${shard}:${accountId}:${seasonId}`;
    let held;
    try {
      held = await withTimeout(hold(id, key), readTimeoutMs);
    } catch (e) {
      console.log(`[RP] history unavailable for ${accountId}: ${e.message}`);
      return matches;
    }

    const capturedAt = now();
    const latest = held.series.at(-1) ?? null;
    const { rankPoint, roundsPlayed, tier } = reading;
    held.series = applyReading(held.series, { rankPoint, roundsPlayed, tier }, capturedAt).slice(-store.SNAPSHOT_LIMIT);
    write({ id, key, held, reading, latest, capturedAt });

    try {
      return attributeRankPoints({ series: held.series, matches });
    } catch (e) {
      console.log(`[RP] attribution failed for ${accountId}: ${e.message}`);
      return matches;
    }
  }

  // annotate() no-ops for free without a database, but a caller that would spend
  // a PUBG request just to feed it cannot afford to find out afterwards.
  function isEnabled() {
    return Boolean(historyStore && historyStore.isConfigured());
  }

  return { annotate, isEnabled };
}

function createNoopRankPointHistoryService() {
  return { annotate: async ({ matches }) => matches, isEnabled: () => false };
}

async function warmRankPointHistory() {
  await store.warm();
}

module.exports = {
  createRankPointHistoryService,
  createNoopRankPointHistoryService,
  warmRankPointHistory,
  READ_TIMEOUT_MS,
};
