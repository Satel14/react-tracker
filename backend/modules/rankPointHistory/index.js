const store = require("./pgStore");
const { readRankedSnapshot, applyReading, sameValues } = require("./reading");
const { attributeRankPoints } = require("./attribute");
const { recordRankPointReading } = require("../runtimeStats");
const { BoundedMap } = require("../boundedMap");

const READ_TIMEOUT_MS = 3000;
// A series is at most 100 short rows, some 10 KB.
const SERIES_IN_MEMORY = 200;

const services = new Set();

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
      .then((series) => ({ series, rowId: series.at(-1)?.id ?? null, lastWrite: Promise.resolve(), sighting: null }));
    remembered.set(id, held);
    held.catch(() => remembered.delete(id));
    return held;
  }

  // When the newest row was last seen, if only memory knows.
  async function saveSighting(held) {
    const { sighting } = held;
    held.sighting = null;
    if (sighting) await historyStore.recordReading(sighting.key, sighting.row, { latest: sighting.row, now: sighting.at });
  }

  // Not awaited by the caller: the response must not wait on, or fail with, the
  // write. In a row, because a repeat has to know the id of the row it repeats.
  function write({ id, key, held, reading, latest, capturedAt }) {
    held.lastWrite = held.lastWrite.then(async () => {
      // A page left open repeats itself every minute, and a database that is
      // asked every minute never sleeps. Lost with the process, a sighting only
      // makes an interval wider.
      if (latest && held.rowId !== null && sameValues(latest, reading)) {
        held.sighting = { key, row: { ...latest, id: held.rowId }, at: capturedAt };
        recordRankPointReading();
        return;
      }
      try {
        await saveSighting(held);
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
        console.log(`[RP] snapshot write rejected for ${key.accountId}: ${e.message || e.code}`);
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
      console.log(`[RP] history unavailable for ${accountId}: ${e.message || e.code}`);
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
      console.log(`[RP] attribution failed for ${accountId}: ${e.message || e.code}`);
      return matches;
    }
  }

  // annotate() no-ops for free without a database, but a caller that would spend
  // a PUBG request just to feed it cannot afford to find out afterwards.
  function isEnabled() {
    return Boolean(historyStore && historyStore.isConfigured());
  }

  const flush = () => Promise.allSettled([...remembered.values()].map(async (loading) => {
    const held = await loading;
    await held.lastWrite;
    await saveSighting(held);
  }));

  services.add(flush);
  return { annotate, isEnabled, flush };
}

function createNoopRankPointHistoryService() {
  return { annotate: async ({ matches }) => matches, isEnabled: () => false, flush: async () => {} };
}

const flushRankPointHistory = () => Promise.all([...services].map((flush) => flush()));

async function warmRankPointHistory() {
  await store.warm();
}

module.exports = {
  createRankPointHistoryService,
  createNoopRankPointHistoryService,
  flushRankPointHistory,
  warmRankPointHistory,
  READ_TIMEOUT_MS,
};
