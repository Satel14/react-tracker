// One census run.
//
// Ask PUBG for its daily sample of matches, keep the ranked ones, and read the
// tier of a bounded random draw of players from each. Storage stays the
// caller's job -- it arrives as a callback, which is what makes this testable
// without a database or a network.
//
// Rows are handed over in batches as they are read, not in one lump at the end.
// The first scheduled run spent about 1900 metered calls and stored nothing,
// because it was cut off before it reached its single closing write.
//
// The one asymmetry worth knowing: /matches is NOT rate limited. It carries no
// rate-limit headers and does not move the counter -- measured, not assumed. So
// classifying all ~1100 matches is free, and only /samples and the per-player
// ranked reads are metered. That is why every match gets classified and only
// fifteen players per ranked lobby get measured.

const { createPacer } = require("./pacer");
const { participantsFromMatch, rosterCount, pickParticipants, PER_MATCH } = require("./sampling");

const BASE = "https://api.pubg.com/shards";
const RANKED_MATCH_TYPE = "competitive";

// Big enough that a full run is a couple of dozen writes rather than a hundred,
// small enough that an interruption costs a few seconds of reading.
const FLUSH_EVERY = 100;

const header = (headers, name) => {
  const raw = typeof headers?.get === "function" ? headers.get(name) : undefined;
  if (raw === null || raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
};

// PUBG lists every ranked mode, in an order of its own, and a mode the player
// never queued is a zero-round shell with an empty tier. Reading whichever key
// came first files a Diamond player under "unranked", and /samples only serves
// recent days, so the mistake cannot be repaired afterwards. Same rule as
// rankPointHistory/reading.js: a played mode first, and only fall back when
// there is nothing better -- older payloads may carry no roundsPlayed at all.
const readModeEntry = (modes) => {
  const entries = Object.entries(modes ?? {});
  return (
    entries.find(([, m]) => Number(m?.roundsPlayed) > 0 && m?.currentTier?.tier) ??
    entries.find(([, m]) => m?.currentTier?.tier) ??
    entries[0]
  );
};

// Whether any two PLAYED modes disagree about where this player stands.
//
// Free: the whole rankedGameModeStats object is already in the response the
// tier was read from, and this is a pass over it rather than a request. Null
// rather than false when there is nothing to compare -- one played mode cannot
// agree or disagree with anything, and recording that as "no conflict" would
// make the column read as evidence it is not.
const modesDisagree = (modes) => {
  const played = Object.values(modes ?? {}).filter(
    (m) => Number(m?.roundsPlayed) > 0 && m?.currentTier?.tier,
  );
  if (played.length < 2) return null;
  const standing = (m) =>
    `${String(m.currentTier.tier).toLowerCase()}/${m.currentTier.subTier}/${m.currentRankPoint}`;
  return new Set(played.map(standing)).size > 1;
};

// Note on why `tier` below is never keyed to the match's `gameMode`, though it
// looks like it should be: PUBG unified RP across modes since Season 36 (patch
// 36.1 notes), so a tier is the same in every mode a player has played --
// measured 2026-09-16 against live accounts. Keying it to the match's mode
// instead would reintroduce the bug the 2026-09-14 audit fixed: a player drawn
// from a squad lobby who has only ever queued ranked squad-fpp would have no
// tier for "squad" and would be filed unranked -- unrepairable afterwards,
// because /samples only serves recent days. So the tier stays the player's
// tier, `tierMode` records which reading was taken, and `tierModeConflict`
// records whether some other played mode disagreed.

// Node's fetch REJECTS on a DNS, socket or TLS error rather than answering a
// non-200, and a truncated body rejects in json(). Unguarded, one blip out of
// the ~3000 calls a run makes throws out of collect and discards everything
// since the last flush -- the failure the batched flush exists to prevent.
const tryCall = async (what) => {
  try {
    return await what();
  } catch (error) {
    console.log(`[census] call failed: ${error.message}`);
    return null;
  }
};

// PUBG buckets its sample by calendar day and answers 400 for a filter under a
// day old, so the window is a DATE at midday, not an offset from now. Buckets
// four days old are still served.
const daysInReach = (at) =>
  [4, 3, 2].map((days) => new Date(at - days * 24 * 3600 * 1000).toISOString().slice(0, 10));

// The share of a day's lobbies, or of its matches, that may be missing from a
// day we call finished. PUBG always drops a few calls, and holding out for the
// last lobby would hold up the days behind this one.
const MAX_MISSING = 0.1;

// Fewer readings than this cannot say whether a day fits its season.
const MIN_TO_JUDGE = 20;

// Left to itself Node waits five minutes for a server that took the request and
// went quiet.
const ANSWER_WITHIN_MS = 15_000;

const collect = async ({
  shard,
  seasonId,
  // Which season a sample day should be measured against. Only the caller can
  // answer that, so it arrives as a function rather than as the season itself.
  seasonFor,
  apiKey,
  fetch: doFetch,
  sleep,
  now = Date.now,
  // Both belong to the whole run, which may have spent time on an earlier day.
  startedAt = now(),
  deadlineMs = 90 * 60_000,
  answerWithinMs = ANSWER_WITHIN_MS,
  perMatch,
  day,
  onObservations,
  onProgress,
  lobbiesHeld,
}) => {
  const pacer = createPacer({ now });
  const headers = { Authorization: `Bearer ${apiKey}`, Accept: "application/vnd.api+json" };

  let windowDate = null;
  let season = null;
  let matchesSeen = 0;
  let matchesFailed = 0;
  let playersFailed = 0;
  let rankedMatches = 0;
  let aborted = false;
  let judged = false;
  let refused = false;
  let stored = 0;
  // Players stored per lobby, by an earlier run or by this one.
  let held = new Map();
  const observations = [];
  const pending = [];

  const outcome = (over) => ({
    windowDate, seasonId: season, matchesSeen, rankedMatches, lobbies: 0, matchesFailed, playersFailed,
    observations, stored, aborted, skipped: false, refused, finished: false, ...over, ...pacer.stats(),
  });

  const msLeft = () => deadlineMs - (now() - startedAt);

  const report = () => {
    if (!onProgress) return;
    onProgress({ windowDate, matchesSeen, rankedMatches, observed: observations.length, stored });
  };

  // A batch that will not land is a dent in the sample. Taking the run down
  // with it would cost the hour of quota that produced the rest.
  const flush = async () => {
    if (!onObservations || !pending.length) return;
    // Asked once, before anything is written: a wrong season date shows as a
    // sample in which hardly anybody has a tier.
    if (!judged && pending.length >= MIN_TO_JUDGE) {
      judged = true;
      refused = pending.filter(({ tier }) => !tier).length > pending.length / 2;
    }
    if (refused) return;
    const batch = pending.splice(0, pending.length);
    try {
      const kept = Number(await onObservations(batch)) || 0;
      stored += kept;
      if (kept) for (const { matchId } of batch) held.set(matchId, (held.get(matchId) ?? 0) + 1);
    } catch (error) {
      console.log(`[census] a batch of ${batch.length} did not store: ${error.message}`);
    }
  };

  const ask = (url) => tryCall(() => doFetch(url, { headers, signal: AbortSignal.timeout(answerWithinMs) }));
  const body = async (response) => tryCall(() => response.json());

  // Only metered calls go through the pacer. /matches is free, so waiting on it
  // would just make the run longer for nothing.
  const metered = async (url) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const delay = pacer.delayBefore(now());
      if (delay > 0) await sleep(delay);

      const response = await ask(url);
      if (!response) continue;
      if (response.status === 429) {
        pacer.rateLimited({ resetAt: header(response.headers, "x-ratelimit-reset") });
        continue;
      }
      pacer.record(now());
      pacer.observe({
        remaining: header(response.headers, "x-ratelimit-remaining"),
        resetAt: header(response.headers, "x-ratelimit-reset"),
      });
      return response;
    }
    return null;
  };

  // 1. The sample: one metered call for ~1100 match ids.
  const sampleUrl = `${BASE}/${shard}/samples?filter[createdAt-start]=${encodeURIComponent(`${day}T12:00:00Z`)}`;
  const sampleResponse = await metered(sampleUrl);
  const sample = sampleResponse?.status === 200 ? await body(sampleResponse) : null;
  if (!sample) return outcome({ matchesFailed: 1, skipReason: `PUBG did not serve the sample of ${day}` });
  windowDate = (sample?.data?.attributes?.createdAt ?? "").slice(0, 10) || null;

  // Everything below stores under, and reads out of, the season of the day PUBG
  // named, which is not always the one the run started with. A day that straddles
  // a reset has none.
  season = seasonFor ? seasonFor(windowDate) : seasonId;
  if (!season) return outcome({ skipped: true, skipReason: "no season owns this window" });

  const matchIds = (sample?.data?.relationships?.matches?.data ?? []).map((m) => m.id);

  // 2. Classify every match. Free, so no pacing and no sampling.
  const ranked = [];
  for (const id of matchIds) {
    if (msLeft() <= 0) {
      aborted = true;
      break;
    }
    const response = await ask(`${BASE}/${shard}/matches/${id}`);
    matchesSeen += 1;
    if (!response || response.status !== 200) {
      matchesFailed += 1;
      continue;
    }
    const payload = await body(response);
    if (!payload) {
      matchesFailed += 1;
      continue;
    }
    if (payload?.data?.attributes?.matchType !== RANKED_MATCH_TYPE) continue;
    rankedMatches += 1;
    ranked.push({
      id,
      gameMode: payload?.data?.attributes?.gameMode ?? null,
      mapName: payload?.data?.attributes?.mapName ?? null,
      matchDuration: Number(payload?.data?.attributes?.duration) || null,
      rosterCount: rosterCount(payload),
      // The performance travels with the draw: picking ids and then looking the
      // stats up again would mean holding every match's payload in memory.
      players: pickParticipants(participantsFromMatch(payload), Math.random, perMatch),
    });
    report();
  }

  // 3. Leave out the lobbies an earlier run already read: a run cut short goes on
  // from there, and reading a lobby twice only adds players from a cluster we
  // hold. A store that cannot answer costs quota, not the day.
  if (lobbiesHeld) {
    try {
      const lobbies = await lobbiesHeld(windowDate, season);
      held = new Map(lobbies.map(({ matchId, players }) => [matchId, players]));
    } catch (error) {
      console.log(`[census] could not read the stored lobbies of ${windowDate}: ${error.message}`);
    }
  }
  // The lobbies there is time for, a tenth of the pace held back.
  const lobbiesIn = (ms) => Math.max(1, Math.floor((pacer.callsWithin(ms) * 0.9) / (perMatch || PER_MATCH)));
  // What makes the day finished: all its lobbies, or as many as a whole run can
  // read. Not what fits into the time left, or a run that lost its time on slow
  // answers would call the day finished after a handful.
  const needed = Math.min(ranked.length, lobbiesIn(deadlineMs));
  // PUBG refuses some reads. Players of one lobby are much alike, so half a draw
  // says most of what a whole one does.
  const isRead = ({ id, players }) => held.has(id) && held.get(id) >= players.length / 2;
  const lobbiesRead = () => ranked.filter(isRead).length;
  const isFinished = () =>
    !aborted &&
    ranked.length > 0 &&
    matchesFailed <= matchesSeen * MAX_MISSING &&
    lobbiesRead() >= needed * (1 - MAX_MISSING);

  if (isFinished()) return outcome({ lobbies: lobbiesRead(), skipped: true, finished: true });

  // More lobbies than the time left can hold: read a random part of them. Whole
  // lobbies left out at random do not bend the shares.
  let unread = ranked.filter((match) => !isRead(match));
  const room = lobbiesIn(msLeft());
  if (unread.length > room) unread = pickParticipants(unread, Math.random, room);

  // 4. Read a tier for each drawn player. Metered, one call each. A lobby read in
  // part gets only the rest of its draw, or it would weigh more than the others.
  const queue = unread.flatMap((match) =>
    match.players.slice(held.get(match.id) ?? 0).map((player) => ({
      matchId: match.id,
      gameMode: match.gameMode,
      mapName: match.mapName,
      matchDuration: match.matchDuration,
      rosterCount: match.rosterCount,
      player,
    })),
  );
  for (let i = 0; i < queue.length; i += 1) {
    if (pacer.shouldAbort({ remainingCalls: queue.length - i, msLeft: msLeft() })) {
      aborted = true;
      break;
    }

    const { matchId, gameMode, mapName, matchDuration, rosterCount: teams, player } = queue[i];
    const response = await metered(
      `${BASE}/${shard}/players/${player.accountId}/seasons/${season}/ranked`,
    );
    if (!response || response.status !== 200) {
      playersFailed += 1;
      continue;
    }

    const payload = await body(response);
    if (!payload) {
      playersFailed += 1;
      continue;
    }
    const modes = payload?.data?.attributes?.rankedGameModeStats;
    const [tierMode = null, first] = readModeEntry(modes) ?? [];
    const tierModeConflict = modesDisagree(modes);
    // A player who has not queued ranked this season answers 200 with nothing.
    // Kept, with a null tier: dropping them would make an unranked bucket
    // impossible and quietly bias the denominator.
    observations.push({
      shard,
      seasonId: season,
      windowDate,
      matchId,
      gameMode,
      accountId: player.accountId,
      tier: first?.currentTier?.tier ? String(first.currentTier.tier).toLowerCase() : null,
      subTier: Number(first?.currentTier?.subTier) || null,
      rankPoint: Number(first?.currentRankPoint) || null,
      observedAt: now(),
      // What the player did in the lobby they were drawn from. Already in the
      // payload the free /matches call returned, so none of this costs quota.
      damageDealt: player.damageDealt,
      kills: player.kills,
      timeSurvived: player.timeSurvived,
      winPlace: player.winPlace,
      rosterCount: teams,
      headshotKills: player.headshotKills,
      assists: player.assists,
      dbnos: player.dbnos,
      revives: player.revives,
      walkDistance: player.walkDistance,
      rideDistance: player.rideDistance,
      mapName,
      matchDuration,
      // Which ranked mode the tier above was read from, and whether any other
      // mode this player has played disagrees with it. See the note below.
      tierMode,
      tierModeConflict,
    });
    pending.push(observations[observations.length - 1]);
    if (pending.length >= FLUSH_EVERY) await flush();
    if (refused) break;
    report();
  }

  await flush();
  report();

  if (refused) {
    return outcome({ skipped: true, skipReason: "most of its players have no tier in the season it was filed under" });
  }
  return outcome({ lobbies: lobbiesRead(), finished: isFinished() });
};

// One run: the oldest day in reach that still has lobbies to read, so a day an
// outage, a deploy or a late schedule cost us is picked up while PUBG serves it.
const collectNext = async ({ closedDays, closeDay, now = Date.now, deadlineMs = 90 * 60_000, ...options }) => {
  const startedAt = now();
  const days = daysInReach(startedAt);
  const closed = (closedDays && (await tryCall(() => closedDays(days)))) || [];
  const open = days.filter((day) => !closed.includes(day) && (!options.seasonFor || options.seasonFor(day)));

  let calls = 0;
  let result = {
    windowDate: days[days.length - 1], matchesSeen: 0, rankedMatches: 0, lobbies: 0, matchesFailed: 0,
    playersFailed: 0, observations: [], stored: 0, aborted: false, refused: false, finished: false,
    rateLimited: 0, skipped: true, skipReason: "nothing in reach is left to collect",
  };
  for (const day of open) {
    result = await collect({ ...options, now, day, startedAt, deadlineMs });
    calls += result.calls;
    if ((result.finished || result.refused) && closeDay) {
      const { windowDate, seasonId, lobbies, refused } = result;
      await tryCall(() => closeDay({ windowDate, seasonId, lobbies, refused }));
    }
    // A day that turned out complete, or that PUBG would not serve, leaves the
    // whole run to the next one. A refused day ends it: the date needs a person.
    if (result.windowDate && (!result.skipped || result.refused)) break;
  }
  return { ...result, calls };
};

module.exports = { collect, collectNext, RANKED_MATCH_TYPE, FLUSH_EVERY };
