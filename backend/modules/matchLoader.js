const {
  shardForMatch,
  fetchPubgJson,
  fetchTelemetryJson,
  findTelemetryUrl,
} = require("./pubgTelemetry");
const { setRateLimited, isRateLimited } = require("./playerRank/state");

const bundleCache = new Map();
const inFlight = new Map();
const BUNDLE_TTL_MS = 10 * 60 * 1000;
// In bytes of telemetry JSON, which take about 1.3 times that once parsed. Node's
// whole heap is 259 MB in a 512 MB container and one match runs 19-25 MB, so
// this is room for one.
const BUNDLE_CACHE_BYTES = 32 * 1024 * 1024;
const BUNDLE_CACHE_ENTRIES = 24;
// Loading holds the text and the parsed copy at once, so matches take turns. The
// page gives up after 45 s: a longer line would only be work for nobody.
const MAX_WAITING = 4;

let now = () => Date.now();
let cachedBytes = 0;
let loading = false;
const waiting = [];

function __clearMatchCache() {
  bundleCache.clear();
  inFlight.clear();
  cachedBytes = 0;
}

function __setMatchCacheClock(fn) {
  now = typeof fn === "function" ? fn : () => Date.now();
}

function __matchCacheStats() {
  return {
    bytes: cachedBytes,
    keys: [...bundleCache.keys()],
    budgetBytes: BUNDLE_CACHE_BYTES,
    ttlMs: BUNDLE_TTL_MS,
    maxEntries: BUNDLE_CACHE_ENTRIES,
    maxWaiting: MAX_WAITING,
  };
}

function evict(cacheKey) {
  const entry = bundleCache.get(cacheKey);
  if (!entry) return;
  bundleCache.delete(cacheKey);
  cachedBytes = Math.max(0, cachedBytes - entry.bytes);
}

function dropExpired(at) {
  for (const [cacheKey, entry] of bundleCache) {
    if (at - entry.storedAt >= BUNDLE_TTL_MS) evict(cacheKey);
  }
}

function readCached(cacheKey, at) {
  const entry = bundleCache.get(cacheKey);
  if (!entry) return null;
  if (at - entry.storedAt >= BUNDLE_TTL_MS) {
    evict(cacheKey);
    return null;
  }
  bundleCache.delete(cacheKey);
  bundleCache.set(cacheKey, entry);
  return entry.bundle;
}

function store(cacheKey, bundle, rawBytes, at) {
  dropExpired(at);
  const bytes = Number.isFinite(rawBytes) && rawBytes > 0 ? rawBytes : BUNDLE_CACHE_BYTES;
  if (bytes > BUNDLE_CACHE_BYTES) return;
  evict(cacheKey);
  bundleCache.set(cacheKey, { bundle, bytes, storedAt: at });
  cachedBytes += bytes;
  // A timer may fire a little before the clock agrees that the time is up.
  setTimeout(() => dropExpired(now()), BUNDLE_TTL_MS + 1000).unref();
  while (cachedBytes > BUNDLE_CACHE_BYTES || bundleCache.size > BUNDLE_CACHE_ENTRIES) {
    const leastRecent = bundleCache.keys().next().value;
    if (leastRecent === undefined || leastRecent === cacheKey) break;
    evict(leastRecent);
  }
}

async function takeTurn(job) {
  if (loading) {
    if (waiting.length >= MAX_WAITING) {
      throw Object.assign(new Error("Too many matches are being prepared right now. Please try again in a minute."), { status: 503, busy: true });
    }
    await new Promise((resolve) => waiting.push(resolve));
  }
  loading = true;
  try {
    return await job();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else loading = false;
  }
}

async function build({ matchShard, matchId }) {
  const matchUrl = `https://api.pubg.com/shards/${matchShard}/matches/${encodeURIComponent(matchId)}`;
  let matchPayload;
  try {
    matchPayload = await fetchPubgJson(matchUrl, true);
  } catch (e) {
    if (/rate limit/i.test(e.message)) setRateLimited();
    throw e;
  }
  const matchAttributes = matchPayload?.data?.attributes || {};
  const telemetryUrl = findTelemetryUrl(matchPayload);
  if (!telemetryUrl) throw new Error("Telemetry asset unavailable for this match");
  const { telemetry, bytes } = await fetchTelemetryJson(telemetryUrl);
  return { bundle: { matchShard, matchAttributes, matchPayload, telemetry }, bytes };
}

async function loadMatchBundle({ shard, matchId }) {
  if (!matchId) throw new Error("matchId is required");
  const matchShard = shardForMatch(shard);
  const cacheKey = `${matchShard}:${matchId}`;
  const cached = readCached(cacheKey, now());
  if (cached) return cached;
  if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);
  if (isRateLimited()) throw new Error("Rate Limit Reached");

  const run = (async () => {
    try {
      return await takeTurn(async () => {
        dropExpired(now());
        const { bundle, bytes } = await build({ matchShard, matchId });
        store(cacheKey, bundle, bytes, now());
        return bundle;
      });
    } finally {
      inFlight.delete(cacheKey);
    }
  })();
  inFlight.set(cacheKey, run);
  return run;
}

module.exports = {
  loadMatchBundle,
  __clearMatchCache,
  __setMatchCacheClock,
  __matchCacheStats,
};
