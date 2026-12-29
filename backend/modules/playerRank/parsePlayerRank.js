const { isStrictAccountId, encodeSegment } = require("../pubgUrlSafety");
const { extractRankedInfo } = require("./ranked");
const { mapPubgStatsToFrontend } = require("./statsMapper");
const { normalizeSeasonId } = require("./season");
const { resolveShard } = require("./platform");
const { createPubgApiClient, isNoAnswer } = require("./pubgApi");
const { isShareSpent } = require("./clientBudget");
const { createPlayerNameService, usableName } = require("./playerName");
const { createSeasonCatalogService } = require("./seasonCatalog");
const { createEmptyMatches, createPlayerEnrichmentService } = require("./enrichment");
const { createRankPointHistoryService } = require("../rankPointHistory");
const { recordRankLookup, recordIncompleteLookup } = require("../runtimeStats");
const { logFailure } = require("../logFailure");
const {
  CACHE_DURATION,
  INCOMPLETE_CACHE_DURATION,
  CURRENT_SEASON_CACHE_DURATION,
  STALE_PLAYER_DATA_CACHE_DURATION,
  clanCache,
  inFlightRankRequests,
  isRateLimited,
  rateLimitEndsAt,
  rememberAnswerKey,
  getUsableAnswer,
  answerKeyCache,
  rememberMissingPlayer,
  isKnownMissing,
  lifetimeStatsCache,
  masteryCache,
  matchSummaryCache,
  matchRegionCache,
  getCachedAccountId,
  setCachedAccountId,
  playerProfileCache,
  playerNameCache,
  PLAYER_NAME_CACHE_DURATION,
  seasonCatalogCache,
  setRateLimited,
  statsCache,
  extrasCache,
  inFlightExtrasRequests,
  inFlightResolveRequests,
  inFlightSeasonCatalogRequests,
  EXTRAS_RETRY_COOLDOWN_MS,
  rankPointReadingCache,
  RANK_POINT_READING_INTERVAL_MS,
} = require("./state");

const NAMED_PARTS = ["season", "ranked", "matches"];

const statsKeyOf = (shard, accountId, seasonId) => `${shard}:${accountId}:${seasonId || "no-season"}`;
const requestKeyOf = (shard, text, seasonId) => `${shard}:${text}:${seasonId || "current"}`;
const isWarm = (entry) => Boolean(entry) && Date.now() - entry.timestamp < entry.maxAge;

const playerNotFound = () => Object.assign(new Error("Player not found"), { status: 404 });
const rateLimitReached = () => Object.assign(new Error("Rate Limit Reached"), { status: 429 });

// The last answer to a part PUBG did not send now, while it may still be shown.
// Not when the key was refused: that has to be seen.
function carry(previous, error) {
  const usable = previous && error?.status !== 401 && Date.now() - previous.asOf < STALE_PLAYER_DATA_CACHE_DURATION;
  return usable ? { ...previous, carried: true } : null;
}

// A part of the answer with the time PUBG gave it, or null when nobody knows.
function settle(result, read, previous) {
  if (result.status === "fulfilled") return { value: read(result.value), asOf: Date.now() };
  if (isNoAnswer(result.reason)) return carry(previous, result.reason);
  return { value: null, asOf: Date.now() };
}

// A season PUBG does not list falls back to the current one.
function pickSeason(catalog, requestedSeasonId) {
  const listed = catalog?.seasons || [];
  const usable = requestedSeasonId && (!listed.length || listed.some((season) => season.id === requestedSeasonId));
  return usable ? requestedSeasonId : catalog?.currentSeasonId || requestedSeasonId || null;
}

// The payload of an entry is always made from its parts, so replacing a part
// also settles what is unanswered, what is old and since when.
function compose({ shard, accountId, playerName, seasonId, catalog, parts, extras, timestamp, maxAge }) {
  const season = parts.season?.value && { id: seasonId, attributes: { gameModeStats: parts.season.value } };
  const ranked = parts.ranked?.value && { id: seasonId, attributes: { rankedGameModeStats: parts.ranked.value } };
  const { data } = mapPubgStatsToFrontend(
    parts.lifetime.value,
    playerName,
    accountId,
    season,
    ranked,
    catalog,
    seasonId,
    shard,
    parts.matches?.value || extras
  );

  const known = Object.values(parts).filter(Boolean);
  const unanswered = NAMED_PARTS.filter((name) => !parts[name]);
  return {
    data: {
      ...data,
      asOf: Math.min(...known.map((part) => part.asOf)),
      nextUpdateAt: timestamp + maxAge,
      ...(known.some((part) => part.carried) && { stale: true }),
      ...(unanswered.length && { unanswered }),
    },
  };
}

// Replaces parts of a stored answer, keeping its age. An answer that has been
// fetched anew in the meantime wins over whatever was made from the old one.
function amend(key, entry, change) {
  const current = statsCache.get(key) || entry;
  if (current.timestamp !== entry.timestamp) return current;

  const next = { ...current, ...change(current) };
  next.data = compose(next);
  statsCache.set(key, next);
  return next;
}

function createProfileExtrasError(error, fallbackProfile = null) {
  return {
    profile: {
      status: "error",
      error: error?.message || String(error || "Profile extras failed"),
      banType: fallbackProfile?.banType || null,
      clan: fallbackProfile?.clan || null,
      survivalMastery: fallbackProfile?.survivalMastery || null,
      weaponMastery: fallbackProfile?.weaponMastery || null,
    },
    matches: createEmptyMatches(),
  };
}

function createParsePlayerRank({
  pubgApiKey,
  rankPointHistory = createRankPointHistoryService(),
  rankPointReadingIntervalMs = RANK_POINT_READING_INTERVAL_MS,
}) {
  const { doRequest } = createPubgApiClient({
    apiKey: pubgApiKey,
    onRateLimit: setRateLimited,
    isPaused: isRateLimited,
  });

  const { getCachedPlayerName, setCachedPlayerName } = createPlayerNameService({
    playerNameCache,
    nameCacheDuration: PLAYER_NAME_CACHE_DURATION,
  });

  const { getSeasonCatalog } = createSeasonCatalogService({
    seasonCatalogCache,
    currentSeasonCacheDuration: CURRENT_SEASON_CACHE_DURATION,
    doRequest,
    inFlightSeasonCatalogRequests,
  });

  const {
    getPlayerProfile, getCachedProfile, rememberProfile, getMatchExtras, getMasteryExtras,
  } = createPlayerEnrichmentService({
    doRequest,
    clanCache,
    masteryCache,
    matchSummaryCache,
    matchRegionCache,
    profileCache: playerProfileCache,
    cacheDuration: CACHE_DURATION,
  });

  const currentName = (shard, accountId) =>
    getCachedProfile(shard, accountId)?.name || getCachedPlayerName(shard, accountId);

  async function findAccount(shard, text) {
    const known = getCachedAccountId(shard, text) || (isStrictAccountId(text) ? text : null);
    if (known) return known;

    console.log(`[PUBG] Resolving player: ${text}`);
    const found = await doRequest(
      `https://api.pubg.com/shards/${encodeSegment(shard)}/players?filter[playerNames]=${encodeSegment(text)}`
    );
    const record = found?.data?.[0];
    if (!record) throw playerNotFound();
    rememberProfile(shard, record);
    setCachedAccountId(shard, text, record.id);
    setCachedPlayerName(shard, record.id, record.attributes?.name);
    return record.id;
  }

  // An id may belong to nobody, and one question settles that before three more
  // are asked. A failure is handed on, so the same record is not asked for again.
  async function checkTypedId(shard, accountId) {
    try {
      const { name } = await getPlayerProfile(shard, accountId);
      setCachedPlayerName(shard, accountId, name);
      setCachedAccountId(shard, name, accountId);
      return null;
    } catch (error) {
      if (error.status === 404) throw error;
      console.log(`[PUBG] Player profile unavailable for ${accountId}: ${error.message}`);
      return error;
    }
  }

  async function seasonsOf(shard) {
    try {
      return { catalog: await getSeasonCatalog(shard), missing: false };
    } catch (error) {
      console.log(`[PUBG] Season catalog unavailable for ${shard}: ${error.message}`);
      return { catalog: null, missing: isNoAnswer(error) };
    }
  }

  function readingIsRecent(key) {
    const last = rankPointReadingCache.get(key);
    return typeof last === "number" && Date.now() - last < rankPointReadingIntervalMs;
  }

  async function fetchEntry({ key, shard, accountId, text, catalog, catalogMissing, seasonId, previous }) {
    const profileError = isStrictAccountId(text) ? await checkTypedId(shard, accountId) : null;
    const playerName = currentName(shard, accountId) || usableName(previous?.playerName) || usableName(text) || accountId;

    const lifetimeKey = `${shard}:${accountId}:lifetime`;
    const oldLifetime = lifetimeStatsCache.get(lifetimeKey);
    const lifetimeIsWarm = Boolean(oldLifetime) && Date.now() - oldLifetime.asOf < CACHE_DURATION;
    console.log(`[PUBG] Fetching fresh stats for ${playerName}`);

    // Three independent endpoints. One after another they cost the sum of three
    // round trips, which is most of what a visitor waits for.
    const statsBase = `https://api.pubg.com/shards/${encodeSegment(shard)}/players/${encodeSegment(accountId)}/seasons`;
    const seasonUrl = seasonId && `${statsBase}/${encodeSegment(seasonId)}`;
    const results = await Promise.allSettled([
      lifetimeIsWarm ? null : doRequest(`${statsBase}/lifetime`),
      seasonUrl ? doRequest(seasonUrl) : null,
      seasonUrl ? doRequest(`${seasonUrl}/ranked`) : null,
    ]);
    const [lifetimeResult, seasonResult, rankedResult] = results;
    [["Season", seasonResult], ["Ranked", rankedResult]].forEach(([label, { reason }]) => {
      if (reason) console.log(`[PUBG] ${label} stats unavailable for ${playerName}: ${reason.message}`);
    });

    // Without lifetime stats there is no payload to build.
    const lifetime = lifetimeIsWarm ? oldLifetime : settle(lifetimeResult, (answer) => answer?.data?.attributes, oldLifetime);
    if (!lifetime?.value) throw lifetimeResult.reason || new Error("No stats found for this player");
    // A carried one is what the cache had, and another lookup may have put a newer one there.
    if (!lifetime.carried) lifetimeStatsCache.set(lifetimeKey, lifetime);

    const parts = { lifetime, season: null, ranked: null, matches: null };
    if (seasonId) {
      parts.season = settle(seasonResult, (answer) => answer?.data?.attributes?.gameModeStats || null, previous?.parts.season);
      parts.ranked = settle(rankedResult, (answer) => answer?.data?.attributes?.rankedGameModeStats || null, previous?.parts.ranked);
    } else if (!catalogMissing) {
      parts.season = { value: null, asOf: Date.now() };
      parts.ranked = parts.season;
    }

    // PUBG is silent and there is a copy to show: no second wait of ten seconds.
    const asked = seasonUrl ? (lifetimeIsWarm ? 2 : 3) : Number(!lifetimeIsWarm);
    const silences = results.map(({ reason }) => reason).filter((reason) => reason?.unreachable);
    const isSilent = Boolean(previous) && silences.length > 0 && silences.length === asked;
    const extras = await getMatchExtras({
      shard, accountId, playerName, profileError: profileError || (isSilent ? silences[0] : null),
    }).catch((error) => {
      logFailure(`matches of ${playerName}`, error);
      return { ...createProfileExtrasError(error), unanswered: true, incomplete: true, failure: error };
    });
    parts.matches = extras.unanswered
      ? carry(previous?.parts.matches, extras.failure)
      : { value: extras, asOf: extras.matches.fetchedAt };

    const isCurrentSeason = Boolean(seasonId) && seasonId === catalog?.currentSeasonId;
    if (isCurrentSeason) {
      rankPointReadingCache.set(key, Date.now());
      const rankedNow = parts.ranked && !parts.ranked.carried ? parts.ranked.value : null;
      if (rankedNow) {
        const matches = await annotate({ shard, accountId, seasonId, stats: rankedNow, playerName, part: parts.matches });
        if (parts.matches) parts.matches = { ...parts.matches, value: { ...parts.matches.value, matches } };
      }
    }

    const answered = Object.values(parts).filter((part) => part && !part.carried);
    const complete = answered.length === 4 && !extras.incomplete && !catalogMissing;
    const entry = {
      shard,
      accountId,
      playerName,
      seasonId,
      catalog,
      parts,
      // Shown in place of the list nobody sent: how many matches there should be.
      extras: parts.matches ? null : extras,
      timestamp: Date.now(),
      maxAge: complete ? CACHE_DURATION : INCOMPLETE_CACHE_DURATION,
    };
    entry.data = compose(entry);

    if (!complete) recordIncompleteLookup();
    // One visitor's used-up share must not decide what the others see.
    const cutShort = [...results.map(({ reason }) => reason), extras.failure].some((error) => error?.ownShare);
    if (!cutShort) statsCache.set(key, entry);
    return { entry, cutShort, askedInVain: !answered.length };
  }

  // The match list with an RP change on every ranked row, and the reading stored
  // on the way. The list stays as it is when that cannot be done.
  async function annotate({ shard, accountId, seasonId, stats, playerName, part }) {
    const matches = part?.value.matches || createEmptyMatches();
    try {
      return await rankPointHistory.annotate({
        shard,
        accountId,
        seasonId,
        rankedGameModeStats: stats,
        rankedInfo: extractRankedInfo(stats),
        matches,
      });
    } catch (error) {
      console.log(`[RP] annotation skipped for ${playerName}: ${error.message}`);
      return matches;
    }
  }

  const inFlightFetches = new Map();

  // The same player by name, by id and by season is one lookup. During the pause
  // one that is already on its way can still be joined.
  async function fetchOnce(key, load) {
    const pending = inFlightFetches.get(key);
    if (pending) return { ...(await pending), joined: true };
    if (isRateLimited()) throw rateLimitReached();

    const request = Promise.resolve().then(load).finally(() => inFlightFetches.delete(key));
    inFlightFetches.set(key, request);
    return request;
  }

  function withCurrentName(key, entry, text) {
    const name = currentName(entry.shard, entry.accountId) || usableName(entry.playerName) || usableName(text) || entry.playerName;
    return name === entry.playerName ? entry : amend(key, entry, () => ({ playerName: name }));
  }

  // The call for the extras often brings the record a lookup did not get.
  async function withOwedMatches(key, entry) {
    const { shard, accountId, playerName, parts } = entry;
    if (parts.matches && !parts.matches.carried) return entry;
    const profile = getCachedProfile(shard, accountId);
    if (!profile || profile.fetchedAt <= entry.timestamp) return entry;

    const extras = await getMatchExtras({ shard, accountId, playerName, profile });
    if (extras.unanswered) return entry;
    return amend(key, entry, (base) => ({
      parts: { ...base.parts, matches: { value: extras, asOf: extras.matches.fetchedAt } },
    }));
  }

  // One ranked request a minute at most, while the rest of the answer stays as
  // it is. The history can only split a session into single matches when
  // readings sit between them, and the page gets the rank that was paid for.
  async function withCurrentRank(key, entry, currentSeasonId) {
    const { shard, accountId, seasonId, playerName, parts } = entry;
    if (!seasonId || seasonId !== currentSeasonId) return entry;
    // Without a rank so far the request would almost certainly buy nothing. The
    // first ranked match of a season is picked up by the next full lookup.
    if (!entry.data.data.season?.rankedInfo) return entry;
    if (!rankPointHistory.isEnabled?.()) return entry;
    if (isRateLimited() || readingIsRecent(key)) return entry;

    // Before the request, so views that arrive together send one, and a failed
    // one waits out the minute too.
    rankPointReadingCache.set(key, Date.now());
    try {
      const answer = await doRequest(
        `https://api.pubg.com/shards/${encodeSegment(shard)}/players/${encodeSegment(accountId)}` +
        `/seasons/${encodeSegment(seasonId)}/ranked`
      );
      const stats = answer?.data?.attributes?.rankedGameModeStats;
      if (!extractRankedInfo(stats)) return entry;

      const ranked = { value: stats, asOf: Date.now() };
      const matches = await annotate({ shard, accountId, seasonId, stats, playerName, part: parts.matches });
      return amend(key, entry, (base) => ({
        parts: {
          ...base.parts,
          ranked,
          ...(base.parts.matches && base.parts.matches === parts.matches && {
            matches: { ...parts.matches, value: { ...parts.matches.value, matches } },
          }),
        },
      }));
    } catch (error) {
      console.log(`[RP] reading refresh skipped for ${playerName}: ${error.message}`);
      return entry;
    }
  }

  async function lookUp({ shard, text, requestedSeasonId, requestKey }) {
    if (isKnownMissing(shard, text)) throw playerNotFound();
    const accountId = await findAccount(shard, text);
    const { catalog, missing } = await seasonsOf(shard);
    const seasonId = pickSeason(catalog, requestedSeasonId);
    const key = statsKeyOf(shard, accountId, seasonId);

    const known = statsCache.get(key);
    let entry = known;
    if (isWarm(known)) {
      recordRankLookup("cached");
      entry = await withOwedMatches(key, withCurrentName(key, known, text));
      entry = await withCurrentRank(key, entry, catalog?.currentSeasonId);
    } else {
      const fetched = await fetchOnce(key, () =>
        fetchEntry({ key, shard, accountId, text, catalog, catalogMissing: missing, seasonId, previous: known })
      );
      recordRankLookup(fetched.joined ? "coalesced" : fetched.askedInVain ? "stale" : "fresh");
      if (fetched.cutShort && fetched.joined && !isShareSpent()) return lookUp({ shard, text, requestedSeasonId, requestKey });
      if (fetched.cutShort) return fetched.entry.data;
      entry = withCurrentName(key, fetched.entry, text);
    }

    rememberAnswerKey(requestKey, key);
    rememberAnswerKey(requestKeyOf(shard, entry.playerName, requestedSeasonId), key);
    rememberAnswerKey(requestKeyOf(shard, accountId, requestedSeasonId), key);
    return entry.data;
  }

  // What is in memory about the player, by whatever he was asked for: a copy
  // that is still good goes out as it is, an older one says so.
  function lastGoodCopy({ shard, text, requestedSeasonId, requestKey }) {
    const accountId = getCachedAccountId(shard, text) || (isStrictAccountId(text) ? text : null);
    const seasonId = pickSeason(seasonCatalogCache.get(shard)?.data, requestedSeasonId);
    const entry = getUsableAnswer(statsKeyOf(shard, accountId, seasonId)) || getUsableAnswer(answerKeyCache.get(requestKey));
    if (!entry) return null;
    if (isWarm(entry)) return entry.data;
    const nextUpdateAt = Math.max(Date.now(), rateLimitEndsAt());
    return { ...entry.data, data: { ...entry.data.data, stale: true, nextUpdateAt } };
  }

  const parsePlayerRank = async (platform, gameid, options = {}) => {
    const shard = resolveShard(platform);
    const text = String(gameid || "").trim();
    const requestedSeasonId = normalizeSeasonId(options?.seasonId);
    const requestKey = requestKeyOf(shard, text, requestedSeasonId);
    const request = { shard, text, requestedSeasonId, requestKey };

    const inFlight = inFlightRankRequests.get(requestKey);
    if (inFlight) {
      recordRankLookup("coalesced");
      // Whoever asked first may have run out of their own share, which says
      // nothing about this visitor's.
      return inFlight.catch((error) => {
        if (!error?.ownShare || isShareSpent()) throw error;
        return parsePlayerRank(platform, gameid, options);
      });
    }

    // Deferred for the same reason as the resolve batch below: the map entry has to
    // exist before anything in the body can throw synchronously.
    const run = Promise.resolve().then(async () => {
      try {
        return await lookUp(request);
      } catch (error) {
        const copy = lastGoodCopy(request);
        // Not of a player who was here today: that no may be a hiccup.
        if (error.status === 404 && !copy && !isKnownMissing(shard, text)) rememberMissingPlayer(shard, text);
        if (!copy || [401, 404].includes(error.status)) throw error;
        logFailure(`rank ${requestKey}`, error);
        recordRankLookup("stale");
        return copy;
      } finally {
        inFlightRankRequests.delete(requestKey);
      }
    });

    inFlightRankRequests.set(requestKey, run);
    return run;
  };

  const MAX_BATCH_RESOLVE_NAMES = 10;

  function seedResolvedRecord(shard, requestedId, record) {
    const recordAccountId = record.id;
    const name = record.attributes.name.trim();

    setCachedPlayerName(shard, recordAccountId, name);
    rememberProfile(shard, record);
    setCachedAccountId(shard, name, recordAccountId);
    setCachedAccountId(shard, requestedId, recordAccountId);
  }

  // Each returned record may satisfy at most one requested id: exact spellings win,
  // then leftovers fall back to a case-insensitive match. Mapping one record onto
  // every requested spelling would cache a different player's account id.
  function matchRecordsToRequestedIds(requestedIds, records) {
    const usable = records.filter(
      (record) =>
        record &&
        record.id &&
        typeof record?.attributes?.name === "string" &&
        record.attributes.name.trim()
    );

    const matches = new Map();
    const consumed = new Set();

    const claim = (requestedId, predicate) => {
      const record = usable.find((candidate) => !consumed.has(candidate) && predicate(candidate));
      if (!record) return;
      consumed.add(record);
      matches.set(requestedId, record);
    };

    requestedIds.forEach((requestedId) => {
      claim(requestedId, (candidate) => candidate.attributes.name.trim() === requestedId);
    });

    requestedIds.forEach((requestedId) => {
      if (matches.has(requestedId)) return;
      const lowered = requestedId.toLowerCase();
      claim(requestedId, (candidate) => candidate.attributes.name.trim().toLowerCase() === lowered);
    });

    return matches;
  }

  async function fetchNameMatches(shard, toFetch) {
    const resolveKey = `${shard}:${[...toFetch].sort().join(",")}`;
    const inFlight = inFlightResolveRequests.get(resolveKey);
    if (inFlight) {
      return inFlight;
    }

    // Deferred to a microtask so the map entry below is always in place before the
    // body runs: a synchronous throw would otherwise reach the finally-block delete
    // first and leave the rejected promise stuck in this TTL-less map forever.
    const run = Promise.resolve().then(async () => {
      try {
        const searchUrl =
          `https://api.pubg.com/shards/${encodeSegment(shard)}/players?` +
          `filter[playerNames]=${toFetch.map(encodeSegment).join(",")}`;

        let searchData;
        try {
          searchData = await doRequest(searchUrl);
        } catch (e) {
          if (e.status === 404) return new Map();
          throw e;
        }

        const matches = matchRecordsToRequestedIds(
          toFetch,
          Array.isArray(searchData?.data) ? searchData.data : []
        );

        matches.forEach((record, requestedId) => {
          seedResolvedRecord(shard, requestedId, record);
        });

        return matches;
      } finally {
        inFlightResolveRequests.delete(resolveKey);
      }
    });

    inFlightResolveRequests.set(resolveKey, run);
    return run;
  }

  async function resolvePlayerBatch(platform, gameIds) {
    const shard = resolveShard(platform);
    const seen = new Set();
    const normalizedIds = (Array.isArray(gameIds) ? gameIds : [])
      .map((rawId) => String(rawId || "").trim())
      .filter((id) => {
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      });

    const resolved = [];
    const missing = [];
    const toResolve = [];

    normalizedIds.forEach((id) => {
      const cachedAccountId = getCachedAccountId(shard, id);
      if (cachedAccountId) {
        resolved.push({
          gameId: id,
          accountId: cachedAccountId,
          name: getCachedPlayerName(shard, cachedAccountId) || id,
        });
        return;
      }

      if (isStrictAccountId(id)) {
        resolved.push({
          gameId: id,
          accountId: id,
          name: getCachedPlayerName(shard, id) || null,
        });
        return;
      }

      toResolve.push(id);
    });

    if (toResolve.length === 0) {
      return { resolved, missing };
    }

    if (isRateLimited()) {
      console.log(`[PUBG] Rate-limit cooldown, skipping batch resolve of ${toResolve.length} name(s)`);
      missing.push(...toResolve);
      return { resolved, missing };
    }

    const toFetch = toResolve.slice(0, MAX_BATCH_RESOLVE_NAMES);
    missing.push(...toResolve.slice(MAX_BATCH_RESOLVE_NAMES));

    const matches = await fetchNameMatches(shard, toFetch);

    toFetch.forEach((id) => {
      const record = matches.get(id);
      if (!record) {
        missing.push(id);
        return;
      }
      resolved.push({
        gameId: id,
        accountId: record.id,
        name: record.attributes.name.trim(),
      });
    });

    return { resolved, missing };
  }

  async function getPlayerExtras(platform, gameid) {
    const shard = resolveShard(platform);
    const text = String(gameid || "").trim();
    const accountId = getCachedAccountId(shard, text) || (isStrictAccountId(text) ? text : null);
    // About seven requests a player, so only for one whose stats were looked up.
    // The page always does that first.
    if (!accountId || !lifetimeStatsCache.has(`${shard}:${accountId}:lifetime`)) throw playerNotFound();

    const extrasKey = `${shard}:${accountId}`;
    const cached = extrasCache.get(extrasKey);
    if (cached) {
      const age = Date.now() - cached.timestamp;
      const maxAge = cached.data?.status === "ok" ? CACHE_DURATION : EXTRAS_RETRY_COOLDOWN_MS;
      if (age < maxAge) return cached.data;
    }

    if (isRateLimited()) {
      if (cached) return cached.data;
      throw rateLimitReached();
    }

    const inFlight = inFlightExtrasRequests.get(extrasKey);
    if (inFlight) return inFlight;

    const run = (async () => {
      try {
        const playerName = currentName(shard, accountId) || text;
        const { ownShare, ...extras } = await getMasteryExtras({ shard, accountId, playerName });
        if (!ownShare) extrasCache.set(extrasKey, { data: extras, timestamp: Date.now() });
        return extras;
      } finally {
        inFlightExtrasRequests.delete(extrasKey);
      }
    })();

    inFlightExtrasRequests.set(extrasKey, run);
    return run;
  }

  return { parsePlayerRank, getPlayerExtras, resolvePlayerBatch, getPlayerProfile };
}

module.exports = {
  createParsePlayerRank,
  createProfileExtrasError,
};
