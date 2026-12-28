const { isAccountIdentifier } = require("../playerIdentity");
const { isStrictAccountId, encodeSegment } = require("../pubgUrlSafety");
const { buildRankBadgeData } = require("./ranked");
const { mapPubgStatsToFrontend } = require("./statsMapper");
const { normalizeSeasonId } = require("./season");
const { resolveShard } = require("./platform");
const { createPubgApiClient } = require("./pubgApi");
const { createPlayerNameService } = require("./playerName");
const { createSteamAvatarService } = require("./steamAvatar");
const { createSeasonCatalogService } = require("./seasonCatalog");
const { createEmptyMatches, createPlayerEnrichmentService } = require("./enrichment");
const { createRankPointHistoryService } = require("../rankPointHistory");
const { recordRankLookup } = require("../runtimeStats");
const {
  CACHE_DURATION,
  CURRENT_SEASON_CACHE_DURATION,
  STEAM_CACHE_DURATION,
  clanCache,
  inFlightRankRequests,
  isRateLimited,
  getStalePlayerData,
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
  setStalePlayerData,
  statsCache,
  steamAvatarCache,
  extrasCache,
  inFlightExtrasRequests,
  inFlightResolveRequests,
  inFlightSeasonCatalogRequests,
  EXTRAS_RETRY_COOLDOWN_MS,
  rankPointReadingCache,
  RANK_POINT_READING_INTERVAL_MS,
} = require("./state");

function shouldReenrich(profile) {
  return !profile || (profile.status !== "ok" && profile.status !== "deferred");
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
  steamApiKey,
  rankPointHistory = createRankPointHistoryService(),
  rankPointReadingIntervalMs = RANK_POINT_READING_INTERVAL_MS,
}) {
  const { doRequest } = createPubgApiClient({
    apiKey: pubgApiKey,
    onRateLimit: setRateLimited,
    isPaused: isRateLimited,
  });

  const { ensurePlayerName, getCachedPlayerName, setCachedPlayerName } = createPlayerNameService({
    playerNameCache,
    nameCacheDuration: PLAYER_NAME_CACHE_DURATION,
    isRateLimited,
    doRequest,
  });

  const { getBestEffortSteamAvatar } = createSteamAvatarService({
    steamApiKey,
    steamAvatarCache,
    steamCacheDuration: STEAM_CACHE_DURATION,
  });

  const { getSeasonCatalog } = createSeasonCatalogService({
    seasonCatalogCache,
    currentSeasonCacheDuration: CURRENT_SEASON_CACHE_DURATION,
    doRequest,
    inFlightSeasonCatalogRequests,
  });

  const { getPlayerProfile, getMatchExtras, getMasteryExtras } = createPlayerEnrichmentService({
    doRequest,
    clanCache,
    masteryCache,
    matchSummaryCache,
    matchRegionCache,
    profileCache: playerProfileCache,
    cacheDuration: CACHE_DURATION,
  });

  async function enrichCachedPayload({
    payload,
    statsCacheKey,
    cachedStats,
    requestKey,
    shard,
    accountId,
    playerName,
    playerRecord,
  }) {
    const cachedData = payload?.data || {};
    const hasProfileExtras = Object.prototype.hasOwnProperty.call(cachedData, "profile");
    const hasMatchExtras = Object.prototype.hasOwnProperty.call(cachedData, "matches");

    if (hasProfileExtras && hasMatchExtras && !shouldReenrich(cachedData.profile)) {
      return payload;
    }

    try {
      const profileExtras = await getMatchExtras({
        shard,
        accountId,
        playerName,
        playerRecord,
      });

      const enrichedPayload = {
        ...payload,
        data: {
          ...cachedData,
          profile: profileExtras?.profile || cachedData.profile || null,
          matches: profileExtras?.matches || cachedData.matches || { summary: { total: 0 }, items: [] },
        },
      };

      statsCache.set(statsCacheKey, {
        ...cachedStats,
        data: enrichedPayload,
      });
      setStalePlayerData(requestKey, enrichedPayload);

      return enrichedPayload;
    } catch (profileExtrasError) {
      console.log(`[PUBG] Cached profile extras unavailable for ${playerName}: ${profileExtrasError.message}`);
      // Keeping whatever match list the cache already held, the same way the
      // success branch above does. createProfileExtrasError returns an empty
      // list, and spreading it unconditionally would let one failed retry blank
      // the Recent Matches card for the rest of the 30-minute TTL.
      const failedExtras = createProfileExtrasError(profileExtrasError, cachedData.profile);
      const enrichedPayload = {
        ...payload,
        data: {
          ...cachedData,
          ...failedExtras,
          matches: cachedData.matches || failedExtras.matches,
        },
      };

      statsCache.set(statsCacheKey, {
        ...cachedStats,
        data: enrichedPayload,
      });
      setStalePlayerData(requestKey, enrichedPayload);

      return enrichedPayload;
    }
  }

  function readingKey(shard, accountId, seasonId) {
    return `${shard}:${accountId}:${seasonId}`;
  }

  function markRankPointReading(shard, accountId, seasonId) {
    rankPointReadingCache.set(readingKey(shard, accountId, seasonId), Date.now());
  }

  function rankPointReadingIsRecent(shard, accountId, seasonId) {
    const last = rankPointReadingCache.get(readingKey(shard, accountId, seasonId));
    return typeof last === "number" && Date.now() - last < rankPointReadingIntervalMs;
  }

  // Attribution can only split a session into single matches when readings sit
  // between them -- and a cache hit used to take none at all, so a player
  // refreshing their own page between matches recorded one reading per
  // CACHE_DURATION and every match in between collapsed into one group.
  //
  // The fix is to make the READING dense, not the payload: one ranked request,
  // rate-limited to rankPointReadingIntervalMs, while the match list, lifetime
  // stats and profile extras all stay cached. The new reading pays off even
  // before the list refreshes, because it lands in the stored series that the
  // next fresh lookup is attributed against.
  async function refreshRankPointReading({
    payload,
    statsCacheKey,
    requestKey,
    shard,
    accountId,
    seasonId,
    playerName,
    isCurrentSeason,
  }) {
    if (!isCurrentSeason || !seasonId) return payload;
    // Ranked stats absent when the payload was built means the request would
    // almost certainly buy nothing. A player's first ranked match of the season
    // is picked up by the next fresh lookup instead.
    if (!payload?.data?.season?.rankedInfo) return payload;
    if (!rankPointHistory.isEnabled || !rankPointHistory.isEnabled()) return payload;
    // Unpinned by design, and the only guard here that is: a cooldown already
    // running sends the request back with stale data long before this point, so
    // the sole way to arrive here rate-limited is a 429 raised by the enrichment
    // above, within this same request. Worth one line to not answer a back-off
    // signal with another request.
    if (isRateLimited()) return payload;
    if (rankPointReadingIsRecent(shard, accountId, seasonId)) return payload;

    // Stamped before the await, so concurrent hits cannot each fire a request,
    // and a failed read waits out the interval instead of retrying on every view.
    markRankPointReading(shard, accountId, seasonId);

    try {
      const rankedUrl =
        `https://api.pubg.com/shards/${encodeSegment(shard)}/players/${encodeSegment(accountId)}` +
        `/seasons/${encodeSegment(seasonId)}/ranked`;
      const rankedData = await doRequest(rankedUrl);
      const rankedGameModeStats = rankedData?.data?.attributes?.rankedGameModeStats;
      if (!rankedGameModeStats) return payload;

      const matches = await rankPointHistory.annotate({
        shard,
        accountId,
        seasonId,
        rankedGameModeStats,
        rankedInfo: payload.data.season.rankedInfo,
        matches: payload.data.matches,
      });
      if (matches === payload.data.matches) return payload;

      const nextPayload = { ...payload, data: { ...payload.data, matches } };
      // The entry keeps its original timestamp on purpose. Bumping it would renew
      // the cached match list for as long as somebody keeps looking, so the list
      // -- and every RP delta drawn on it -- would never refresh at all.
      const currentEntry = statsCache.get(statsCacheKey);
      if (currentEntry) {
        statsCache.set(statsCacheKey, { ...currentEntry, data: nextPayload });
      }
      setStalePlayerData(requestKey, nextPayload);

      return nextPayload;
    } catch (readingError) {
      console.log(`[RP] reading refresh skipped for ${playerName}: ${readingError.message}`);
      return payload;
    }
  }

  function repairCachedPayload({
    cachedPayload,
    requestedPlayerId,
    playerName,
  }) {
    let nextPayload = cachedPayload;
    let changed = false;
    let nextPlayerName = playerName;

    const rawCachedHandle = nextPayload?.data?.platformInfo?.platformUserHandle;
    const cachedHandle = typeof rawCachedHandle === "string" ? rawCachedHandle.trim() : "";
    const usableName = (candidate) =>
      typeof candidate === "string" && candidate.trim() && !isAccountIdentifier(candidate.trim())
        ? candidate.trim()
        : "";
    const repairedName = usableName(playerName) || usableName(cachedHandle) || usableName(requestedPlayerId);

    if (repairedName) {
      nextPlayerName = repairedName;
      if (cachedHandle !== repairedName) {
        nextPayload = {
          ...nextPayload,
          data: {
            ...(nextPayload?.data || {}),
            platformInfo: {
              ...(nextPayload?.data?.platformInfo || {}),
              platformUserHandle: repairedName,
            },
          },
        };
        changed = true;
      }
    }

    const cachedRankedInfo = nextPayload?.data?.season?.rankedInfo;
    if (cachedRankedInfo?.tier) {
      const expectedBadge = buildRankBadgeData(cachedRankedInfo.tier, cachedRankedInfo.subTier);
      const expectedIconUrl = expectedBadge.iconUrl;
      const expectedFallbackUrl = expectedBadge.iconFallbackUrl;
      const currentIconUrl = cachedRankedInfo.iconUrl;
      const currentFallbackUrl = cachedRankedInfo.iconFallbackUrl;

      if (
        typeof expectedIconUrl === "string" &&
        (expectedIconUrl !== currentIconUrl || expectedFallbackUrl !== currentFallbackUrl)
      ) {
        const byMode = Array.isArray(cachedRankedInfo.byMode)
          ? cachedRankedInfo.byMode.map((entry) => {
            const badge = buildRankBadgeData(entry?.tier, entry?.subTier);
            return {
              ...entry,
              iconUrl: badge.iconUrl,
              iconFallbackUrl: badge.iconFallbackUrl,
            };
          })
          : cachedRankedInfo.byMode;

        nextPayload = {
          ...nextPayload,
          data: {
            ...(nextPayload?.data || {}),
            season: {
              ...(nextPayload?.data?.season || {}),
              rankedInfo: {
                ...cachedRankedInfo,
                iconUrl: expectedIconUrl,
                iconFallbackUrl: expectedFallbackUrl,
                byMode,
              },
            },
          },
        };

        changed = true;
      }
    }

    return {
      changed,
      payload: nextPayload,
      playerName: nextPlayerName,
    };
  }

  const parsePlayerRank = async (platform, gameid, options = {}) => {
    const shard = resolveShard(platform);
    const requestedSeasonId = normalizeSeasonId(options?.seasonId);
    const requestedPlayerId = String(gameid || "").trim();
    const requestKey = `${shard}:${requestedPlayerId}:${requestedSeasonId || "current"}`;
    const staleByRequest = getStalePlayerData(requestKey);

    const inFlight = inFlightRankRequests.get(requestKey);
    if (inFlight) {
      recordRankLookup("coalesced");
      return inFlight;
    }

    if (isRateLimited()) {
      if (staleByRequest) {
        console.log(`[PUBG] Rate-limit cooldown, serving stale cache for ${requestedPlayerId}`);
        recordRankLookup("stale");
        return staleByRequest;
      }
      console.log(`[PUBG] Rate-limit cooldown, failing fast for ${requestedPlayerId}`);
      throw new Error("Rate Limit Reached");
    }

    // Deferred for the same reason as the resolve batch below: the map entry has to
    // exist before anything in the body can throw synchronously.
    const run = Promise.resolve().then(async () => {
      try {
        let accountId = getCachedAccountId(shard, requestedPlayerId);
        let playerName = requestedPlayerId;
        let playerRecord = null;

        if (!accountId) {
          if (isStrictAccountId(requestedPlayerId)) {
            accountId = requestedPlayerId;
            try {
              playerRecord = await getPlayerProfile(shard, accountId);
            } catch (profileError) {
              console.log(`[PUBG] Player profile unavailable for ${accountId}: ${profileError.message}`);
            }
            const resolvedName = playerRecord?.attributes?.name;
            if (typeof resolvedName === "string" && resolvedName.trim()) {
              playerName = resolvedName.trim();
              setCachedPlayerName(shard, accountId, playerName);
            } else {
              playerName = await ensurePlayerName(shard, accountId, requestedPlayerId);
            }
          } else {
            console.log(`[PUBG] Resolving player: ${requestedPlayerId}`);
            const searchUrl =
              `https://api.pubg.com/shards/${encodeSegment(shard)}/players?` +
              `filter[playerNames]=${encodeSegment(requestedPlayerId)}`;
            const searchData = await doRequest(searchUrl);

            if (!searchData.data || searchData.data.length === 0) {
              throw new Error("Player not found");
            }

            playerRecord = searchData.data[0];
            accountId = playerRecord.id;
            playerName = playerRecord.attributes.name;
            setCachedAccountId(shard, requestedPlayerId, accountId);
            setCachedPlayerName(shard, accountId, playerName);
            playerProfileCache.set(`${shard}:${accountId}`, {
              data: playerRecord,
              timestamp: Date.now(),
            });
          }
        } else {
          console.log(`[PUBG] Cache hit for player ID: ${requestedPlayerId} -> ${accountId}`);
          if (isAccountIdentifier(requestedPlayerId) || requestedPlayerId === accountId) {
            playerName = await ensurePlayerName(
              shard,
              accountId,
              getCachedPlayerName(shard, accountId) || requestedPlayerId
            );
          } else {
            playerName = getCachedPlayerName(shard, accountId) || requestedPlayerId;
          }
        }

        if (isAccountIdentifier(playerName) && !isAccountIdentifier(requestedPlayerId)) {
          playerName = requestedPlayerId;
        }

        if (isAccountIdentifier(playerName)) {
          const resolvedName = await ensurePlayerName(shard, accountId, playerName);
          if (resolvedName && !isAccountIdentifier(resolvedName)) {
            playerName = resolvedName;
          }
        }

        let seasonCatalog = null;
        try {
          seasonCatalog = await getSeasonCatalog(shard);
        } catch (seasonCatalogError) {
          const cachedCatalog = seasonCatalogCache.get(shard);
          if (cachedCatalog?.data) {
            seasonCatalog = cachedCatalog.data;
            console.log(`[PUBG] Using cached season catalog for ${shard}: ${seasonCatalogError.message}`);
          } else {
            console.log(`[PUBG] Season catalog unavailable for ${shard}: ${seasonCatalogError.message}`);
          }
        }

        const seasonIds = new Set((seasonCatalog?.seasons || []).map((season) => season.id));
        const targetSeasonId =
          requestedSeasonId && (seasonIds.size === 0 || seasonIds.has(requestedSeasonId))
            ? requestedSeasonId
            : seasonCatalog?.currentSeasonId || requestedSeasonId || null;

        const statsCacheKey = `${shard}:${accountId}:${targetSeasonId || "no-season"}`;
        const cachedStats = statsCache.get(statsCacheKey);
        if (cachedStats && Date.now() - cachedStats.timestamp < CACHE_DURATION) {
          // Here rather than at statsCache.get(): the entry above may be past
          // its TTL, and that lookup goes upstream like any other.
          recordRankLookup("cached");
          const normalized = repairCachedPayload({
            cachedPayload: cachedStats.data,
            requestedPlayerId,
            playerName,
          });

          if (normalized.changed) {
            statsCache.set(statsCacheKey, {
              ...cachedStats,
              data: normalized.payload,
            });
            setStalePlayerData(requestKey, normalized.payload);
          }

          console.log(`[PUBG] Serving cached stats for ${normalized.playerName} (${targetSeasonId || "no-season"})`);
          const enriched = await enrichCachedPayload({
            payload: normalized.payload,
            statsCacheKey,
            cachedStats,
            requestKey,
            shard,
            accountId,
            playerName: normalized.playerName,
            playerRecord,
          });

          // After enrichment, so the reading is attributed against the payload
          // that is actually being served and cached.
          return refreshRankPointReading({
            payload: enriched,
            statsCacheKey,
            requestKey,
            shard,
            accountId,
            seasonId: targetSeasonId,
            playerName: normalized.playerName,
            isCurrentSeason: Boolean(targetSeasonId && targetSeasonId === seasonCatalog?.currentSeasonId),
          });
        }

        const lifetimeCacheKey = `${shard}:${accountId}:lifetime`;
        const cachedLifetime = lifetimeStatsCache.get(lifetimeCacheKey);
        const lifetimeIsCached = Boolean(
          cachedLifetime && Date.now() - cachedLifetime.timestamp < CACHE_DURATION
        );

        if (!lifetimeIsCached) {
          console.log(`[PUBG] Fetching fresh stats for ${playerName}`);
        }

        // Three independent endpoints, and nothing here reads another's answer.
        // Run serially they cost the sum of three round trips to PUBG -- measured
        // at ~1.0s against ~0.44s for the same three together, which is most of
        // what a visitor waits through on a cold lookup. Nothing is skipped when
        // an earlier leg fails, so a broken season no longer hides ranked.
        const statsBase = `https://api.pubg.com/shards/${encodeSegment(shard)}/players/${encodeSegment(accountId)}/seasons`;
        const seasonSegment = targetSeasonId ? encodeSegment(targetSeasonId) : null;
        const [lifetimeResult, seasonResult, rankedResult] = await Promise.allSettled([
          lifetimeIsCached ? null : doRequest(`${statsBase}/lifetime`),
          seasonSegment ? doRequest(`${statsBase}/${seasonSegment}`) : null,
          seasonSegment ? doRequest(`${statsBase}/${seasonSegment}/ranked`) : null,
        ]);

        let lifetimeAttributes = null;
        if (lifetimeIsCached) {
          lifetimeAttributes = cachedLifetime.data;
        } else {
          // The only leg that is allowed to fail the whole lookup: without
          // lifetime stats there is no payload to build.
          if (lifetimeResult.status === "rejected") {
            throw lifetimeResult.reason;
          }

          const lifetimeData = lifetimeResult.value;
          if (!lifetimeData || !lifetimeData.data || !lifetimeData.data.attributes) {
            throw new Error("No stats found for this player");
          }

          lifetimeAttributes = lifetimeData.data.attributes;
          lifetimeStatsCache.set(lifetimeCacheKey, {
            data: lifetimeAttributes,
            timestamp: Date.now(),
          });
        }

        let seasonData = null;
        if (seasonResult.status === "rejected") {
          console.log(`[PUBG] Season stats unavailable for ${playerName}: ${seasonResult.reason.message}`);
        } else if (seasonResult.value && seasonResult.value.data && seasonResult.value.data.attributes) {
          seasonData = {
            id: targetSeasonId,
            attributes: seasonResult.value.data.attributes,
          };
        }

        let rankedSeasonData = null;
        if (rankedResult.status === "rejected") {
          console.log(`[PUBG] Ranked season stats unavailable for ${playerName}: ${rankedResult.reason.message}`);
        } else if (
          rankedResult.value &&
          rankedResult.value.data &&
          rankedResult.value.data.attributes &&
          rankedResult.value.data.attributes.rankedGameModeStats
        ) {
          rankedSeasonData = {
            id: targetSeasonId,
            attributes: rankedResult.value.data.attributes,
          };
        }

        // Only PUBG's own 404 says there is nothing. Anything else is a question
        // left open, and kept it would read as "unranked" for half an hour.
        const unanswered = [seasonResult, rankedResult].some(
          (leg) => leg.status === "rejected" && leg.reason?.status !== 404
        );

        const selectedSeasonId = seasonData?.id || targetSeasonId || seasonCatalog?.currentSeasonId || null;
        const displayPlayerName =
          isAccountIdentifier(playerName) && !isAccountIdentifier(requestedPlayerId)
            ? requestedPlayerId
            : playerName;

        setCachedPlayerName(shard, accountId, displayPlayerName);
        let resolvedAvatar = null;
        if (shard === "steam") {
          resolvedAvatar = await getBestEffortSteamAvatar(requestedPlayerId, displayPlayerName);
        }

        let profileExtras = null;
        try {
          profileExtras = await getMatchExtras({
            shard,
            accountId,
            playerName: displayPlayerName,
            playerRecord,
          });
        } catch (profileExtrasError) {
          console.log(`[PUBG] Profile extras unavailable for ${displayPlayerName}: ${profileExtrasError.message}`);
          profileExtras = createProfileExtrasError(profileExtrasError);
        }

        const mappedData = mapPubgStatsToFrontend(
          lifetimeAttributes,
          displayPlayerName,
          accountId,
          seasonData,
          rankedSeasonData,
          seasonCatalog,
          selectedSeasonId,
          shard,
          resolvedAvatar,
          profileExtras
        );

        if (
          rankedSeasonData?.attributes?.rankedGameModeStats &&
          selectedSeasonId &&
          selectedSeasonId === seasonCatalog?.currentSeasonId
        ) {
          try {
            mappedData.data.matches = await rankPointHistory.annotate({
              shard,
              accountId,
              seasonId: selectedSeasonId,
              rankedGameModeStats: rankedSeasonData.attributes.rankedGameModeStats,
              rankedInfo: mappedData.data.season?.rankedInfo || null,
              matches: mappedData.data.matches,
            });
          } catch (rankPointError) {
            console.log(`[RP] annotation skipped for ${displayPlayerName}: ${rankPointError.message}`);
          }
          // This fetch took a reading of its own, so a cache hit a moment later
          // has nothing to add.
          markRankPointReading(shard, accountId, selectedSeasonId);
        }

        if (!unanswered) {
          statsCache.set(statsCacheKey, { data: mappedData, timestamp: Date.now() });
          setStalePlayerData(requestKey, mappedData);
          if (displayPlayerName && displayPlayerName !== requestedPlayerId && !isAccountIdentifier(displayPlayerName)) {
            setStalePlayerData(`${shard}:${displayPlayerName}:${requestedSeasonId || "current"}`, mappedData);
          }
        }

        recordRankLookup("fresh");
        return mappedData;
      } catch (e) {
        if (String(e.message).includes("Rate Limit")) {
          const stale =
            staleByRequest ||
            getStalePlayerData(requestKey) ||
            getStalePlayerData(`${shard}:${requestedPlayerId}:current`);
          if (stale) {
            console.log(`[PUBG] Rate limited, serving stale cache for ${requestedPlayerId}`);
            recordRankLookup("stale");
            return stale;
          }
        }

        console.log("PUBG API Error:", e.message);
        throw Error(e.message);
      } finally {
        inFlightRankRequests.delete(requestKey);
      }
    });

    inFlightRankRequests.set(requestKey, run);
    return run;
  };

  async function resolveAccountId(shard, requestedPlayerId) {
    const cached = getCachedAccountId(shard, requestedPlayerId);
    if (cached) return cached;
    if (isStrictAccountId(requestedPlayerId)) return requestedPlayerId;

    const searchUrl =
      `https://api.pubg.com/shards/${encodeSegment(shard)}/players?` +
      `filter[playerNames]=${encodeSegment(requestedPlayerId)}`;
    const searchData = await doRequest(searchUrl);
    if (!searchData.data || searchData.data.length === 0) {
      throw new Error("Player not found");
    }
    const record = searchData.data[0];
    setCachedAccountId(shard, requestedPlayerId, record.id);
    setCachedPlayerName(shard, record.id, record.attributes.name);
    return record.id;
  }

  const MAX_BATCH_RESOLVE_NAMES = 10;

  function seedResolvedRecord(shard, requestedId, record) {
    const recordAccountId = record.id;
    const name = record.attributes.name.trim();

    setCachedPlayerName(shard, recordAccountId, name);
    playerProfileCache.set(`${shard}:${recordAccountId}`, {
      data: record,
      timestamp: Date.now(),
    });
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
          if (e.message === "Player not found") return new Map();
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
    const requestedPlayerId = String(gameid || "").trim();
    if (!requestedPlayerId) throw new Error("Player not found");

    let accountId;
    if (isRateLimited()) {
      accountId = getCachedAccountId(shard, requestedPlayerId) ||
        (isStrictAccountId(requestedPlayerId) ? requestedPlayerId : null);
      if (!accountId) throw new Error("Rate Limit Reached");
    } else {
      accountId = await resolveAccountId(shard, requestedPlayerId);
    }

    const extrasKey = `${shard}:${accountId}`;
    const cached = extrasCache.get(extrasKey);
    if (cached) {
      const age = Date.now() - cached.timestamp;
      const maxAge = cached.data?.status === "ok" ? CACHE_DURATION : EXTRAS_RETRY_COOLDOWN_MS;
      if (age < maxAge) return cached.data;
    }

    if (isRateLimited()) {
      if (cached) return cached.data;
      throw new Error("Rate Limit Reached");
    }

    const inFlight = inFlightExtrasRequests.get(extrasKey);
    if (inFlight) return inFlight;

    const run = (async () => {
      try {
        const playerName = getCachedPlayerName(shard, accountId) || requestedPlayerId;
        const extras = await getMasteryExtras({ shard, accountId, playerName });
        extrasCache.set(extrasKey, { data: extras, timestamp: Date.now() });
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
  shouldReenrich,
  createProfileExtrasError,
};
