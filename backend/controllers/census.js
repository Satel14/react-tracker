const { isAuthorised } = require("../modules/tierCensus/auth");
const { collectNext } = require("../modules/tierCensus/collector");
const { createRunner } = require("../modules/tierCensus/runner");
const {
  recordObservations, readWindow, readCoverage, readLatestSeason, readRankPoints,
  readLobbyCounts, readLobbyTiers, readClosedDays, closeDay,
} = require("../modules/tierCensus/pgStore");
const { getCurrentSeasonId, getSeasonCatalog } = require("../modules/getSeasonCatalog");
const {
  seasonForWindow, seasonDay, previousSeasonId, seasonStartDate, seasonEndDate,
} = require("../modules/tierCensus/seasonWindow");
const { estimateIcc, PER_MATCH } = require("../modules/tierCensus/sampling");
const { tierShare, rpThresholds } = require("../modules/tierCensus/stats");
const { lobbyMix } = require("../modules/tierCensus/lobbyMix");
const { benchmarks } = require("../modules/tierCensus/benchmarks");
const { isDbFailing, getDbErrorSequence } = require("../modules/db/health");

const SHARD = "steam";

// A run walks ~1100 free match reads and then one metered call per drawn
// player. Well under the six hours a GitHub Actions job gets, and the pacer
// aborts rather than overrun it.
const RUN_DEADLINE_MS = 80 * 60_000;

// Pooling days is how the interval narrows; a week is the first window that
// carries a useful one.
const DEFAULT_DAYS = 7;

// For the first days after a reset the rows say only that almost nobody has
// placed yet, so the finished season stands until the new one has three days
// behind it. Three days end the noise of a single day, not the climb back: in
// Seasons 43 and 44 that took four to seven weeks, which is what seasonDay lets
// the page say.
const MIN_WINDOWS = 3;

// The collector runs once a day, and until 2026-09-10 this endpoint read the raw
// observations back on EVERY request: two queries returning one row per sampled
// account, ~1 MB of Neon transfer a time. It is called from the player page, so
// crawlers alone were enough to spend the project's whole monthly allowance in
// ten days, which took recent searches and RP history down with it.
//
// A published daily statistic does not need to be recomputed per visitor.
//
// Six hours rather than something cautious like thirty minutes, because this TTL
// is only a backstop: a finished collection clears the cache outright (see
// runCensus), so the figure is never stale for having been cached -- it is stale
// only if the collector did not run, in which case a shorter TTL would just
// re-read the same rows. The difference is 4 cold reads a day against 48.
const DISTRIBUTION_CACHE_MS = 6 * 60 * 60 * 1000;

// Kept shorter than the in-process TTL on purpose. A visitor re-asking hourly is
// answered from memory at no cost to Postgres, while a CDN or browser holding
// the answer for six hours could outlive a collection that has already replaced
// it -- and nothing downstream can be told to drop it early.
const DISTRIBUTION_HTTP_MAX_AGE_S = 60 * 60;

// A read that failed is cached too -- briefly. Long enough that a database in
// trouble is not asked again by every visitor, short enough that the page
// recovers on its own within a minute of the database doing so.
const DISTRIBUTION_ERROR_CACHE_MS = 60 * 1000;

// Last resort only. Reached when PUBG's catalog cannot be asked and no override
// is set, so an answer built on it goes out as no-store and PUBG is asked again
// a minute later.
// Kept in step with json/season-dates.json, which a rollover updates anyway --
// censusController.test.js fails when the two drift.
const FALLBACK_SEASON = "division.bro.official.pc-2018-44";

// What a poll is allowed to see. The raw observations are a couple of thousand
// rows and belong in Postgres, not in a status response.
const summarise = (result) => ({
  windowDate: result.windowDate,
  seasonId: result.seasonId,
  matchesSeen: result.matchesSeen,
  rankedMatches: result.rankedMatches,
  // Ranked lobbies of the day that have been read, in this run or before.
  lobbies: result.lobbies,
  finished: result.finished,
  matchesFailed: result.matchesFailed,
  playersFailed: result.playersFailed,
  observed: result.observations?.length ?? 0,
  stored: result.stored,
  meteredCalls: result.calls,
  rateLimited: result.rateLimited,
  aborted: result.aborted,
  skipped: Boolean(result.skipped),
  refused: Boolean(result.refused),
  skipReason: result.skipReason,
});

const createCensusController = ({
  collect: doCollect = collectNext,
  store = recordObservations,
  readWindow: doReadWindow = readWindow,
  readCoverage: doReadCoverage = readCoverage,
  readLatestSeason: doReadLatestSeason = readLatestSeason,
  readRankPoints: doReadRankPoints = readRankPoints,
  benchmarks: buildBenchmarks = benchmarks,
  readLobbyCounts: doReadLobbyCounts = readLobbyCounts,
  readLobbyTiers: doReadLobbyTiers = readLobbyTiers,
  readClosedDays: doReadClosedDays = readClosedDays,
  closeDay: doCloseDay = closeDay,
  currentSeason = () => getCurrentSeasonId(SHARD),
  // The same catalog the line above reads, and the same cached fetch: the
  // rollover rule needs the season below the current one to attribute a sample
  // day played before the reset.
  previousSeason = async () => previousSeasonId(await getSeasonCatalog(SHARD)),
  startDateOf = seasonStartDate,
  endDateOf = seasonEndDate,
  token = () => process.env.CENSUS_TOKEN,
} = {}) => {
  const runner = createRunner({ collect: doCollect });

  // The override first, so a catalog that is ever wrong about which season is
  // current can be corrected without a deploy.
  const resolveSeason = async () => {
    const override = process.env.PUBG_CENSUS_SEASON;
    if (override) return { season: override, guessed: false };
    try {
      const resolved = await currentSeason();
      if (resolved) return { season: resolved, guessed: false };
    } catch (error) {
      console.log(`[census] could not resolve the current season: ${error.message}`);
    }
    return { season: FALLBACK_SEASON, guessed: true };
  };

  const seasonBefore = async () => {
    try {
      return await previousSeason();
    } catch (error) {
      console.log(`[census] could not resolve the previous season: ${error.message}`);
      return null;
    }
  };

  // Which season a given sample day should be measured against. The catalog is
  // asked once per run and the answer covers every day the run may look at.
  const windowSeason = async ({ season, guessed }) => {
    // A pinned season means "collect for exactly this one", which is also how
    // a day the rule below declines to attribute gets backfilled by hand.
    if (process.env.PUBG_CENSUS_SEASON) return () => season;

    const previous = await seasonBefore();
    const startDate = startDateOf(season);
    const previousEndDate = previous ? endDateOf(previous) : null;
    const endDate = guessed ? endDateOf(season) : null;
    return (windowDate) =>
      seasonForWindow({
        windowDate, currentSeasonId: season, previousSeasonId: previous, startDate, previousEndDate, endDate,
      });
  };

  let inFlight = Promise.resolve();

  // 404 rather than 401, on every guarded route: an unauthorised caller learns
  // nothing about whether they exist.
  const notFound = (res) => res.status(404).json({ status: 404, message: "Not found" });

  // POST /api/census/run -- the scheduled job's entry point.
  //
  // Starts the run and answers straight away. It used to hold the response open
  // for the whole collection, which Render's proxy cut at thirty minutes: the
  // job saw a 502, and because the rows were written in one closing batch, an
  // hour of PUBG quota went into the bin. The job now polls getStatus, which
  // doubles as the inbound traffic that stops a free instance from spinning
  // down under its own background work.
  const runCensus = async (req, res) => {
    if (!isAuthorised(req.headers, token())) return notFound(res);

    const resolved = await resolveSeason();
    const seasonFor = await windowSeason(resolved);
    const started = runner.start({
      shard: SHARD,
      seasonId: resolved.season,
      seasonFor,
      apiKey: process.env.PUBG_API_KEY,
      fetch: globalThis.fetch,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      deadlineMs: RUN_DEADLINE_MS,
      onObservations: store,
      lobbiesHeld: (windowDate, forSeason) =>
        doReadLobbyCounts({ shard: SHARD, seasonId: forSeason, windowDate }),
      // A day refused under one season is open under another, which is what
      // correcting the season dates turns it into.
      closedDays: async (days) =>
        (await doReadClosedDays({ shard: SHARD, days }))
          .filter((day) => !day.refused || day.seasonId === seasonFor(day.windowDate))
          .map((day) => day.windowDate),
      closeDay: (day) => doCloseDay({ shard: SHARD, ...day }),
    });

    // New rows make the published result stale the moment they land -- clear
    // rather than wait out the TTL. A run that stored nothing changed nothing,
    // and a rebuild reads every row of the week.
    if (started.done) {
      inFlight = started.done.then(() => {
        if (runner.status().result?.stored !== 0) invalidateDistribution();
      });
    }

    return res.status(200).json({
      status: 200,
      data: { started: started.started, runId: started.runId, reason: started.reason },
    });
  };

  // GET /api/census/status -- how the job learns the outcome.
  const getStatus = async (req, res) => {
    if (!isAuthorised(req.headers, token())) return notFound(res);

    const status = runner.status();
    return res.status(200).json({
      status: 200,
      data: {
        state: status.state,
        runId: status.runId,
        startedAt: status.startedAt,
        finishedAt: status.finishedAt,
        progress: status.progress,
        message: status.message,
        result: status.result ? summarise(status.result) : undefined,
      },
    });
  };

  // GET /api/census/lobbies?day=&season= -- one day as tier counts per lobby. The
  // job keeps it as a file, because PUBG will not serve the day a second time.
  const getLobbies = async (req, res) => {
    if (!isAuthorised(req.headers, token())) return notFound(res);

    const { day, season } = req.query ?? {};
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        typeof season !== "string" || !/^division\.bro\.official\.[a-z0-9.-]{1,48}$/i.test(season)) {
      return res.status(422).json({ status: 422, message: "A day and a season id are needed" });
    }

    const lobbies = await doReadLobbyTiers({ shard: SHARD, seasonId: season, windowDate: day });
    return res.status(200).json({
      status: 200,
      data: { shard: SHARD, seasonId: season, windowDate: day, perMatch: PER_MATCH, lobbies },
    });
  };

  // The published result for one window width, built from the raw observations.
  // Every caller goes through the cache in getDistribution -- this is the only
  // thing in the module that touches Postgres per request.
  const buildDistribution = async (days, currentSeasonId) => {
    let season = currentSeasonId;
    const errorSequence = getDbErrorSequence("census");
    let coverage = await doReadCoverage({ shard: SHARD, seasonId: season, days });
    // A failed read reports no windows either, and that is not a young season.
    const answered = getDbErrorSequence("census") === errorSequence;

    // Too new to say anything: stand on the last season that can.
    if (answered && coverage.windows < MIN_WINDOWS) {
      const latest = await doReadLatestSeason({
        shard: SHARD,
        exclude: season,
        minWindows: MIN_WINDOWS,
      });
      if (latest && latest !== season) {
        season = latest;
        coverage = await doReadCoverage({ shard: SHARD, seasonId: season, days });
      }
    }

    const rows = await doReadWindow({ shard: SHARD, seasonId: season, days });

    // An extra, not the point of this endpoint: the tier bars must still ship
    // if the rank points cannot be read.
    let rpPercentiles = null;
    try {
      rpPercentiles = rpThresholds(await doReadRankPoints({ shard: SHARD, seasonId: season, days }));
    } catch (error) {
      console.log(`[census] could not build the RP table: ${error.message}`);
    }

    // An extra, like the RP table: built from `rows`, which are already in
    // hand, so it costs no query -- but a throw here must not cost the page its
    // tier bars.
    let mix = null;
    try {
      mix = lobbyMix(rows);
    } catch (error) {
      console.log(`[census] could not build the lobby mix: ${error.message}`);
    }

    // An extra, like the RP table and the lobby mix: built from `rows`, already
    // in hand, so it costs no query -- and a throw here must not cost the page
    // its tier bars.
    //
    // metricWindows, not windows. `windows` counts days the census collected,
    // which will clear MIN_WINDOWS from the day this ships and says nothing
    // about whether any of those days carries a benchmark. Publishing a
    // one-day reading is the defect PR #88 fixed for the tier shares: by the
    // second day of a reset people have placed again, so one busy day passes
    // every per-tier test and still measures re-climbing rather than standing.
    let marks = null;
    if (Number(coverage.metricWindows) >= MIN_WINDOWS) {
      try {
        marks = buildBenchmarks(rows);
      } catch (error) {
        console.log(`[census] could not build the benchmarks: ${error.message}`);
      }
    }

    // Tiers come from what was measured, including the untiered bucket -- a
    // player who has not queued ranked this season is a real part of the
    // denominator, not a gap to be quietly dropped.
    const buckets = new Map();
    for (const row of rows) {
      const key = row.tier ?? "unranked";
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }

    const tiers = [...buckets.entries()]
      .map(([tier, count]) => {
        const icc = estimateIcc(rows, tier === "unranked" ? null : tier);
        return { tier, count, ...tierShare({ successes: count, n: rows.length, clusterSize: PER_MATCH, icc }) };
      })
      .sort((a, b) => b.count - a.count);

    // The age at the newest sample, not today's: one that grew by itself would
    // have the nightly job commit an unchanged reading every day.
    const startDate = startDateOf(season);
    const before = !startDate && season === currentSeasonId ? await seasonBefore() : null;
    const age = seasonDay({
      windowDate: coverage.lastDate,
      startDate,
      previousEndDate: before ? endDateOf(before) : null,
    });

    return {
      status: 200,
      data: {
        seasonId: season,
        // Whether this is the season being played right now. False means the
        // page is showing a finished season while the new one fills up, and
        // it has to say so rather than pass it off as current.
        current: season === currentSeasonId,
        seasonDay: age,
        shard: SHARD,
        days,
        // Everything the page needs to show its working rather than just a
        // percentage: how many accounts, how many lobbies, and over what dates.
        accounts: rows.length,
        matches: coverage.matches,
        windows: coverage.windows,
        // How many of those windows carry the match-performance columns, which
        // is a different question and the only one answerable from outside the
        // process. Those columns arrive by an ALTER that can fail on ownership
        // against a live table; when it does, the store falls back to its
        // narrow statements, logs one line, and the benchmarks never appear --
        // indistinguishable from "not enough windows yet" unless this number is
        // published. Deliberately NOT carried into the committed snapshot: the
        // page never reads it, and that file ships in the frontend bundle.
        metricWindows: Number(coverage.metricWindows) || 0,
        firstDate: coverage.firstDate,
        lastDate: coverage.lastDate,
        missingDays: coverage.missingDays ?? [],
        perMatch: PER_MATCH,
        // The RP standing at each whole percentile, index 0 the top of the
        // ladder. Lets a player page place a visitor without a query of its
        // own. Null when the sample is too thin to cut.
        rpPercentiles,
        lobbyMix: mix,
        // What a player of each tier does in one ranked match. Absent or null
        // when the sample cannot carry it; the page has its own empty state.
        benchmarks: marks,
        tiers,
      },
    };
  };

  const distributionCache = new Map();
  const inFlightDistribution = new Map();
  // Bumped on every invalidation, so a build that started before one can tell
  // that its result is already out of date by the time it lands.
  let cacheGeneration = 0;
  const invalidateDistribution = () => {
    cacheGeneration += 1;
    distributionCache.clear();
  };

  function startDistribution(days) {
    // Deferred to a microtask for the same reason as the in-flight maps in
    // parsePlayerRank: the entry has to be in place before anything that could
    // throw synchronously runs, or the finally below would delete it first and
    // leave a rejected promise wedged in the map.
    const generation = cacheGeneration;
    const run = Promise.resolve().then(async () => {
      const errorSequence = getDbErrorSequence("census");
      try {
        const { season, guessed } = await resolveSeason();
        // Still the same guess, so still the same answer: PUBG can be away for
        // days, and each build reads every row of the week.
        const held = distributionCache.get(days);
        if (guessed && held && Date.now() < held.rereadAt) {
          held.timestamp = Date.now();
          return held;
        }

        const body = await buildDistribution(days, season);
        // A payload assembled while Postgres was failing, or for a season we
        // only guessed at, is not the published result. It may stand in for a
        // minute, and no CDN is told to keep it.
        const failed = isDbFailing("census") || getDbErrorSequence("census") !== errorSequence;
        const provisional = guessed || failed;
        const at = Date.now();
        const entry = {
          body,
          timestamp: at,
          rereadAt: failed ? at : at + DISTRIBUTION_CACHE_MS,
          maxAge: provisional ? DISTRIBUTION_ERROR_CACHE_MS : DISTRIBUTION_CACHE_MS,
          header: provisional
            ? "no-store"
            : `public, max-age=${DISTRIBUTION_HTTP_MAX_AGE_S}, stale-while-revalidate=3600`,
        };
        // Only if nothing invalidated the cache while this was building. A run
        // that lands mid-build clears the cache, and without this check the
        // pre-collection payload would be written straight back over it and
        // published for the full TTL -- making the clear a no-op.
        if (generation === cacheGeneration) distributionCache.set(days, entry);
        return entry;
      } finally {
        inFlightDistribution.delete(days);
      }
    });

    inFlightDistribution.set(days, run);
    return run;
  }

  const getDistribution = async (req, res) => {
    // Rounded, not just clamped: all three census queries bind this to $3::int,
    // so a fraction reaches Postgres as "1.5", fails the cast and is recorded as
    // a database failure -- which an unauthenticated query string must not be
    // able to do.
    const days = Math.min(90, Math.max(1, Math.round(Number(req.query?.days)) || DEFAULT_DAYS));

    const cached = distributionCache.get(days);
    if (cached && Date.now() - cached.timestamp < cached.maxAge) {
      res.set("Cache-Control", cached.header);
      return res.status(200).json(cached.body);
    }

    try {
      const entry = await (inFlightDistribution.get(days) || startDistribution(days));
      res.set("Cache-Control", entry.header);
      return res.status(200).json(entry.body);
    } catch (e) {
      return res.status(200).json({ status: 200, message: e.message });
    }
  };

  // Test seam, as in pgStore's __reset: lets a spec await the background run
  // instead of racing it on a timer.
  const __idle = () => inFlight;

  return { runCensus, getStatus, getLobbies, getDistribution, __idle, __clearDistributionCache: () => distributionCache.clear() };
};

const defaultController = createCensusController();

module.exports = {
  createCensusController,
  runCensus: defaultController.runCensus,
  getStatus: defaultController.getStatus,
  getLobbies: defaultController.getLobbies,
  getDistribution: defaultController.getDistribution,
};
