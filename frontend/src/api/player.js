import { API_TIMEOUT_MS, requestTimeoutError } from './apiBase'
import { adoptResponse, get, post } from './fetch'
import { rankPreloadKey, takeRankPreload } from './rankPreload'

const MATCH_CACHE_TTL_MS = 5 * 60 * 1000;
const MATCH_CACHE_LIMIT = 3;

const matchUrl = (part, matchId, shard, accountId, playerName) => {
  const params = new URLSearchParams();
  if (shard) params.set("shard", shard);
  if (accountId) params.set("accountId", accountId);
  if (playerName) params.set("playerName", playerName);
  const query = params.toString();
  return `/match/${encodeURIComponent(matchId)}/${part}${query ? `?${query}` : ""}`;
};

// Shares a request that is under way and keeps good answers. No toast: the match
// page says itself what went wrong. With `signal` the page takes back a request
// whose answer it no longer waits for.
const matchLoader = (part) => {
  const requests = new Map();

  return (matchId, shard, accountId, playerName, signal) => {
    const url = matchUrl(part, matchId, shard, accountId, playerName);
    const now = Date.now();
    const cached = requests.get(url);

    if (cached && cached.expiresAt > now) {
      requests.delete(url);
      requests.set(url, cached);
      return cached.promise;
    }

    if (cached) requests.delete(url);

    const entry = {
      expiresAt: now + MATCH_CACHE_TTL_MS,
      promise: null,
    };
    const forget = () => {
      if (requests.get(url) === entry) requests.delete(url);
    };
    // At once, so that a visitor who comes straight back does not get the
    // request he has just taken back.
    signal?.addEventListener("abort", forget);
    entry.promise = get(url, false, { signal }).finally(() => signal?.removeEventListener("abort", forget)).then(
      (response) => {
        // The API sends most failures as 200 with a message and no data.
        if (!response?.data) forget();
        return response;
      },
      (error) => {
        forget();
        throw error;
      }
    );
    requests.set(url, entry);

    while (requests.size > MATCH_CACHE_LIMIT) {
      const oldest = requests.keys().next().value;
      requests.delete(oldest);
    }

    return entry.promise;
  };
};

export const getPlayerSteamName = (text) =>
  post(
    "/player/steamid",
    {
      text,
    },
    false
  );

// `notify` is off for a request whose failure the page shows itself or keeps
// quiet about. `source` marks a lookup nobody typed in: "overlay" or "refresh".
export const getPlayerData = async (platform, gameId, seasonId = null, { notify = true, source } = {}) => {
  // Only the page's first lookup can match: the inline script asks for the
  // current season, and by the time anything requests a past one the preload is
  // long consumed.
  const preloaded = seasonId ? null : takeRankPreload(rankPreloadKey(platform, gameId));

  const body = { platform, gameId, seasonId, ...(source ? { source } : {}) };

  if (preloaded) {
    const result = await preloaded;

    if (!result?.preloadFailed && result) {
      return adoptResponse(result, notify);
    }

    if (result?.preloadFailed) {
      // The lookup was bounded once, in total, before the preload existed, and
      // it stays bounded once: a preload that ran out of time reports that, and
      // one that died earlier hands the replacement only what is left. Starting
      // a fresh wait on top of a spent one made the visitor sit through both.
      const remainingMs = result.timedOut
        ? 0
        : API_TIMEOUT_MS - Math.max(0, Date.now() - (result.startedAt ?? Date.now()));

      if (remainingMs <= 0) throw requestTimeoutError();

      return post("/player/rank", body, notify, { timeoutMs: remainingMs });
    }
    // Anything unrecognisable: fall through to an ordinary request.
  }

  return post("/player/rank", body, notify);
};

export const getPlayerReports = (accountId, playerName) =>
  post(
    "/player/reports",
    {
      accountId,
      playerName,
    },
    false
  );

export const getPlayerExtras = (platform, gameId) =>
  post("/player/extras", { platform, gameId }, false);

export const resolvePlayers = (platform, gameIds) =>
  post("/player/resolve", { platform, gameIds }, false);

export const locatePlayer = (platform, gameId) =>
  post("/player/locate", { platform, gameId }, false);

export const checkPcLauncher = (platform, accountId) =>
  post("/player/launcher", { platform, accountId }, false);

export const getLiveSnapshot = () =>
  get("/player/live", false);

export const getRecentSearches = () =>
  get("/player/recent", false);

export const getAggregateHeatmap = ({ shard, accountId, playerName, map, matchIds }) =>
  post(
    "/player/heatmap/aggregate",
    { shard, accountId, playerName, map, matchIds },
    false
  );

export const getMatchReplay = matchLoader("replay");
export const getMatchAnalysis = matchLoader("analysis");

const loadMatchScoreboard = matchLoader("scoreboard");

export const getMatchScoreboard = (...match) =>
  loadMatchScoreboard(...match).catch((error) => {
    // A server without this address yet; its analysis carries the same table.
    if (error?.status !== 404) throw error;
    return getMatchAnalysis(...match);
  });
