const { test } = require("node:test");
const assert = require("node:assert/strict");
const { collect, collectNext } = require("./collector");

const SEASON = "division.bro.official.pc-2018-42";
const account = (i) => `account.${String(i).padStart(32, "0")}`;

// A fake PUBG that answers from a script, records what was asked, and never
// sleeps -- the pacer's delays are handed to an injected sleep.
const fakeApi = (options = {}) => {
  const {
    matchTypes = [], ranked = () => "gold", fail = () => null, rankedStats,
    stats = () => ({}), rosters = 16, mapName = "Baltic_Main", duration = 1834,
    servesAskedDay = false,
  } = options;
  // A destructuring default fires on `undefined` whether or not the key was
  // passed at all, so `gameMode: undefined` (used to simulate a match payload
  // with no game mode) would otherwise be silently coerced back to "squad".
  const gameMode = "gameMode" in options ? options.gameMode : "squad";
  const asked = [];
  const ids = matchTypes.map((_, i) => `match-${i}`);
  return {
    asked,
    ids,
    fetch: async (url) => {
      asked.push(url);
      const forced = fail(url);
      if (forced) return forced;

      if (url.includes("/samples")) {
        const day = servesAskedDay ? decodeURIComponent(url).match(/=(\d{4}-\d{2}-\d{2})T/)[1] : "2026-08-30";
        return {
          status: 200,
          headers: new Map(),
          json: async () => ({
            data: {
              attributes: { createdAt: `${day}T00:00:00Z` },
              relationships: { matches: { data: ids.map((id) => ({ id })) } },
            },
          }),
        };
      }

      if (url.includes("/matches/")) {
        const index = ids.indexOf(url.split("/matches/")[1]);
        return {
          status: 200,
          headers: new Map(),
          json: async () => ({
            data: { id: ids[index], attributes: { matchType: matchTypes[index], gameMode, mapName, duration } },
            included: [
              ...Array.from({ length: 60 }, (_, p) => ({
                type: "participant",
                attributes: { stats: { playerId: account(index * 100 + p), ...stats(index, p) } },
              })),
              ...Array.from({ length: rosters }, () => ({ type: "roster" })),
            ],
          }),
        };
      }

      // ranked lookup
      const tier = ranked(url);
      const rankedGameModeStats = rankedStats
        ? rankedStats(url)
        : tier
        ? { squad: { roundsPlayed: 20, currentTier: { tier, subTier: "2" }, currentRankPoint: 2400 } }
        : {};
      return {
        status: 200,
        headers: new Map([["x-ratelimit-remaining", "90"], ["x-ratelimit-reset", "9999999999"]]),
        json: async () => ({ data: { attributes: { rankedGameModeStats } } }),
      };
    },
  };
};

const run = (api, over = {}) =>
  collect({
    shard: "steam",
    seasonId: SEASON,
    apiKey: "k",
    day: "2026-08-30",
    fetch: api.fetch,
    sleep: async () => {},
    now: () => 0,
    deadlineMs: 90 * 60_000,
    ...over,
  });

test("classifies the sample and only measures ranked matches", async () => {
  const api = fakeApi({ matchTypes: ["official", "competitive", "airoyale", "competitive"] });
  const result = await run(api);
  assert.equal(result.matchesSeen, 4);
  assert.equal(result.rankedMatches, 2);
  const rankedLookups = api.asked.filter((u) => u.includes("/ranked"));
  assert.ok(rankedLookups.length > 0);
});

// Classifying matches is free -- /matches carries no rate-limit headers and
// does not move the counter. Only /samples and the per-player ranked reads are
// metered, which is why every match gets classified and only 15 players per
// ranked lobby get measured.
test("draws a bounded sample from each ranked lobby, not the whole thing", async () => {
  const api = fakeApi({ matchTypes: ["competitive"] });
  const result = await run(api);
  assert.equal(result.observations.length, 15);
  assert.ok(result.observations.length < 60);
});

test("records the match each observation came from", async () => {
  const api = fakeApi({ matchTypes: ["competitive"] });
  const result = await run(api);
  for (const row of result.observations) {
    assert.equal(row.matchId, "match-0");
    assert.equal(row.shard, "steam");
    assert.equal(row.seasonId, SEASON);
  }
});

test("dates observations by the sample window, not by the clock", async () => {
  const api = fakeApi({ matchTypes: ["competitive"] });
  const result = await run(api);
  assert.equal(result.windowDate, "2026-08-30");
  assert.ok(result.observations.every((r) => r.windowDate === "2026-08-30"));
});

// A player who has not queued ranked this season returns 200 with no stats. The
// sample cannot show an unranked bucket if those are silently dropped, so they
// are kept with a null tier and counted.
test("keeps a player who has no ranked stats, with no tier", async () => {
  const api = fakeApi({
    matchTypes: ["competitive"],
    ranked: (url) => (url.includes(account(3)) ? null : "gold"),
  });
  const result = await run(api);
  const untiered = result.observations.filter((r) => r.tier === null);
  assert.ok(untiered.length <= 1);
  assert.equal(result.observations.length, 15, "an untiered player is still an observation");
});

// Matchmaking queues are separate per mode and the pooled reading mixes them;
// a window collected without this can never be split retroactively.
test("carries the match's game mode onto every observation drawn from it", async () => {
  const api = fakeApi({ matchTypes: ["competitive"], gameMode: "duo" });
  const result = await run(api);
  assert.ok(result.observations.length > 0);
  assert.ok(result.observations.every((o) => o.gameMode === "duo"));
});

test("a match payload with no game mode records null rather than a guess", async () => {
  const api = fakeApi({ matchTypes: ["competitive"], gameMode: undefined });
  const result = await run(api);
  assert.ok(result.observations.every((o) => o.gameMode === null));
});

test("normalises the tier to lower case so it joins the ladder", async () => {
  const api = fakeApi({ matchTypes: ["competitive"], ranked: () => "Crystal" });
  const result = await run(api);
  assert.ok(result.observations.every((r) => r.tier === "crystal"));
});

test("survives a match that will not load", async () => {
  const api = fakeApi({
    matchTypes: ["competitive", "competitive"],
    fail: (url) => (url.includes("match-0") ? { status: 503, headers: new Map(), json: async () => ({}) } : null),
  });
  const result = await run(api);
  assert.equal(result.rankedMatches, 1);
  assert.equal(result.matchesFailed, 1);
});

test("survives a player lookup that will not load", async () => {
  let first = true;
  const api = fakeApi({
    matchTypes: ["competitive"],
    fail: (url) => {
      if (!url.includes("/ranked") || !first) return null;
      first = false;
      return { status: 500, headers: new Map(), json: async () => ({}) };
    },
  });
  const result = await run(api);
  assert.equal(result.playersFailed, 1);
  assert.equal(result.observations.length, 14);
});

// Failures are not random -- they cluster where the rate limit bites -- so the
// page has to be able to say how many there were.
test("reports its own failures rather than hiding them", async () => {
  const api = fakeApi({ matchTypes: ["competitive"] });
  const result = await run(api);
  assert.equal(typeof result.matchesFailed, "number");
  assert.equal(typeof result.playersFailed, "number");
  assert.equal(typeof result.rateLimited, "number");
});

test("backs off instead of hammering when the API says slow down", async () => {
  let sent = 0;
  const api = fakeApi({
    matchTypes: ["competitive"],
    fail: (url) => {
      if (!url.includes("/ranked")) return null;
      sent += 1;
      return sent === 1
        ? { status: 429, headers: new Map([["x-ratelimit-reset", "1"]]), json: async () => ({}) }
        : null;
    },
  });
  const slept = [];
  const result = await run(api, { sleep: async (ms) => slept.push(ms) });
  assert.equal(result.rateLimited, 1);
  assert.ok(slept.some((ms) => ms > 0), "never slept after a 429");
});

test("an empty sample is a result, not a crash", async () => {
  const api = fakeApi({ matchTypes: [] });
  const result = await run(api);
  assert.equal(result.rankedMatches, 0);
  assert.deepEqual(result.observations, []);
});

test("waits a full fallback window before retrying a 429 without a reset header", async () => {
  let at = 1_000_000;
  const attempts = [];
  const slept = [];
  const result = await collect({
    shard: "steam",
    seasonId: SEASON,
    apiKey: "k",
    day: "2026-08-30",
    now: () => at,
    sleep: async (ms) => { slept.push(ms); at += ms; },
    fetch: async () => {
      attempts.push(at);
      return { status: attempts.length === 1 ? 429 : 500, headers: new Headers() };
    },
  });
  assert.equal(result.rateLimited, 1);
  assert.deepEqual(slept, [60_000]);
  assert.deepEqual(attempts, [1_000_000, 1_060_000]);
});

test("stops early rather than overrun the time it was given", async () => {
  const api = fakeApi({ matchTypes: Array(200).fill("competitive") });
  const result = await run(api, { deadlineMs: 1 });
  assert.equal(result.aborted, true);
  assert.ok(result.observations.length < 200 * 15);
});

// --- incremental storage -------------------------------------------------
//
// The first scheduled run spent ~1900 metered calls and stored nothing: the
// collector accumulated everything in memory and handed it over in one batch at
// the very end, and the run never reached the end. Anything that survives the
// run has to be written while it is still going.

const { FLUSH_EVERY } = require("./collector");

const competitive = (n) => Array(n).fill("competitive");

test("writes while the run is going rather than once at the end", async () => {
  // Seven lobbies at fifteen players each is 105 observations -- one full batch
  // and a remainder. Storing at the end would be a single call of 105.
  const api = fakeApi({ matchTypes: competitive(7) });
  const batches = [];
  await run(api, { onObservations: async (rows) => { batches.push(rows.length); return rows.length; } });

  assert.equal(batches.length, 2, `expected a flush mid-run, got batches ${JSON.stringify(batches)}`);
  assert.equal(batches[0], FLUSH_EVERY);
  assert.equal(batches[1], 105 - FLUSH_EVERY);
});

test("every observation is handed to the store exactly once", async () => {
  const api = fakeApi({ matchTypes: competitive(7) });
  const seen = [];
  const result = await run(api, { onObservations: async (rows) => { seen.push(...rows); return rows.length; } });

  assert.equal(seen.length, result.observations.length);
  assert.equal(new Set(seen.map((r) => r.accountId)).size, seen.length, "an account was flushed twice");
});

test("does not bother the store with an empty final batch", async () => {
  // Six lobbies is exactly 90 -- under one batch, so there is a remainder to
  // flush. Five would be 75. Either way the store must never see zero rows.
  const api = fakeApi({ matchTypes: competitive(6) });
  const batches = [];
  await run(api, { onObservations: async (rows) => { batches.push(rows.length); return rows.length; } });

  assert.ok(batches.length > 0, "nothing was flushed at all");
  assert.ok(batches.every((n) => n > 0), `an empty batch was flushed: ${JSON.stringify(batches)}`);
});

test("reports how many rows the store actually kept", async () => {
  const api = fakeApi({ matchTypes: competitive(7) });
  // The store dedupes by account, so it keeps fewer rows than it is offered.
  const result = await run(api, { onObservations: async (rows) => rows.length - 1 });

  assert.equal(result.stored, 103, "stored should sum what the store reported, not what was offered");
});

// Neon drops idle connections and a batch can fail on its own. Losing one batch
// is a dent in a sample; losing the run because of it is an hour of quota.
test("a store that fails does not take the run down with it", async () => {
  const api = fakeApi({ matchTypes: competitive(7) });
  let call = 0;
  const result = await run(api, {
    onObservations: async (rows) => {
      call += 1;
      if (call === 1) throw new Error("connection terminated unexpectedly");
      return rows.length;
    },
  });

  assert.equal(call, 2, "the second batch must still be attempted");
  assert.equal(result.stored, 5, "only the batch that landed counts");
  assert.equal(result.observations.length, 105, "the run itself finished");
});

test("runs fine with no store attached", async () => {
  const api = fakeApi({ matchTypes: competitive(2) });
  const result = await run(api);
  assert.equal(result.observations.length, 30);
  assert.equal(result.stored, 0);
});

// The runner turns this into the status a poller reads. Without it a wedged run
// and a working one look identical from outside.
test("reports progress as it goes so a stuck run is visible", async () => {
  const api = fakeApi({ matchTypes: competitive(3) });
  const updates = [];
  await run(api, { onProgress: (p) => updates.push({ ...p }) });

  assert.ok(updates.length > 1, "progress should be reported more than once");
  const last = updates[updates.length - 1];
  assert.equal(last.matchesSeen, 3);
  assert.equal(last.rankedMatches, 3);
  assert.equal(last.observed, 45);
});

// --- the sample window ---
//
// PUBG buckets its sample by calendar day, so the filter picks a DAY, not a
// moment. The first version subtracted 26 hours from "now", which meant the day
// it landed on depended on the hour the job happened to fire. GitHub's
// scheduler once fired 4h54m late and the run silently collected a different
// day than the one before it.

const at = (iso) => Date.parse(iso);

// What a run that fires at this moment asks PUBG for, oldest first: a sample
// that will not load sends it on through every day in reach.
const windowsAsked = async (fired) => {
  const api = fakeApi({ fail: (url) => (url.includes("/samples") ? { status: 404, headers: new Map() } : null) });
  await collectNext({ shard: "steam", seasonId: SEASON, apiKey: "k", fetch: api.fetch, sleep: async () => {}, now: () => at(fired) });
  return api.asked.map((url) => decodeURIComponent(url).match(/\[createdAt-start\]=(.+)$/)[1]);
};

test("the windows are fixed calendar days, not offsets from now", async () => {
  assert.deepEqual(await windowsAsked("2026-09-01T05:04:00Z"), [
    "2026-08-28T12:00:00Z", "2026-08-29T12:00:00Z", "2026-08-30T12:00:00Z",
  ]);
});

test("the hour the run fires does not move the windows", async () => {
  const early = await windowsAsked("2026-09-01T00:10:00Z");
  const late = await windowsAsked("2026-09-01T05:04:00Z");
  const latest = await windowsAsked("2026-09-01T23:50:00Z");

  assert.deepEqual(early, late, "a run delayed by five hours must ask for the same days");
  assert.deepEqual(late, latest, "even a run delayed most of a day must ask for the same days");
});

test("no window sits inside PUBG's 24-hour cutoff", async () => {
  // Asking for anything under a day old answers HTTP 400. The earliest a run
  // can fire is midnight, and that is the case with the least margin.
  for (const hour of ["00:00:00", "06:00:00", "12:00:00", "23:59:59"]) {
    const fired = `2026-09-01T${hour}Z`;
    const newest = (await windowsAsked(fired)).pop();
    const hoursBack = (at(fired) - at(newest)) / 3600e3;
    assert.ok(hoursBack >= 36, `fired at ${hour}, window only ${hoursBack}h back`);
    assert.ok(hoursBack <= 60, `fired at ${hour}, window ${hoursBack}h back is needlessly stale`);
  }
});

test("the windows step back across a month boundary", async () => {
  assert.equal((await windowsAsked("2026-09-01T12:00:00Z")).pop(), "2026-08-30T12:00:00Z");
  assert.equal((await windowsAsked("2026-03-01T12:00:00Z")).pop(), "2026-02-27T12:00:00Z");
});


// --- which lobbies of the day are still to read ---
//
// A day is finished when its lobbies are read, not when one row of it exists.
// Reading a lobby again only adds players from a cluster we already hold, so a
// run goes for the lobbies that are not read yet and leaves the rest alone.

const lobbiesRead = (api) => {
  const drawn = api.asked.filter((u) => u.includes("/ranked")).map((u) => Number(u.match(/account\.0*(\d+)\//)?.[1] ?? 0));
  return [...new Set(drawn.map((id) => `match-${Math.floor(id / 100)}`))].sort();
};

const keepAll = async (rows) => rows.length;

// What the store answers about lobbies an earlier run has read.
const read = (ids, players = 15) => ids.map((matchId) => ({ matchId, players }));

test("a day whose lobbies are all in the store costs no player read", async () => {
  const api = fakeApi({ matchTypes: competitive(4) });
  const result = await run(api, { lobbiesHeld: async () => read(api.ids) });

  assert.equal(result.skipped, true);
  assert.equal(result.finished, true);
  assert.equal(result.windowDate, "2026-08-30", "the window still has to be reported");
  assert.equal(result.calls, 1, "only the sample itself is metered");
  assert.deepEqual(lobbiesRead(api), []);
});

test("a day cut short goes on with the lobbies that have no row", async () => {
  const api = fakeApi({ matchTypes: competitive(6) });
  const result = await run(api, {
    lobbiesHeld: async () => read(["match-0", "match-1", "match-3"]),
    onObservations: keepAll,
  });

  assert.deepEqual(lobbiesRead(api), ["match-2", "match-4", "match-5"]);
  assert.equal(result.skipped, false);
  assert.equal(result.stored, 45);
  assert.equal(result.lobbies, 6);
  assert.equal(result.finished, true);
});

// PUBG refuses some reads, and a few players say little about their lobby. The
// rest of the draw is read, not a new one on top: a lobby has to weigh the same
// whichever way it was collected.
test("a lobby with less than half of its draw stored is read up to a whole one", async () => {
  const api = fakeApi({ matchTypes: competitive(3) });
  const result = await run(api, {
    lobbiesHeld: async () => [...read(["match-0"], 8), ...read(["match-1"], 7), ...read(["match-2"], 1)],
    onObservations: keepAll,
  });

  assert.deepEqual(lobbiesRead(api), ["match-1", "match-2"]);
  assert.equal(result.observations.filter(({ matchId }) => matchId === "match-1").length, 8);
  assert.equal(result.observations.filter(({ matchId }) => matchId === "match-2").length, 14);
  assert.equal(result.lobbies, 3);
  assert.equal(result.finished, true);
});

test("asks about the window PUBG returned, not the one we asked for", async () => {
  const api = fakeApi({ matchTypes: competitive(1) });
  const seen = [];
  await run(api, { lobbiesHeld: async (windowDate) => { seen.push(windowDate); return []; } });

  assert.deepEqual(seen, ["2026-08-30"]);
});

test("collects as usual when the window is new", async () => {
  const api = fakeApi({ matchTypes: competitive(2) });
  const result = await run(api, { lobbiesHeld: async () => [] });

  assert.equal(result.skipped, false);
  assert.equal(result.observations.length, 30);
});

test("collects as usual when nothing says what is stored", async () => {
  const api = fakeApi({ matchTypes: competitive(2) });
  const result = await run(api);

  assert.equal(result.skipped, false);
  assert.equal(result.observations.length, 30);
});

// --- when a day counts as finished ---

test("a day is finished once its lobbies are in the store", async () => {
  const api = fakeApi({ matchTypes: competitive(7) });
  const result = await run(api, { onObservations: keepAll });

  assert.equal(result.finished, true);
  assert.equal(result.lobbies, 7);
  assert.equal(result.seasonId, SEASON);
});

test("batches the store lost leave the day open", async () => {
  const api = fakeApi({ matchTypes: competitive(14) });
  let batch = 0;
  const result = await run(api, {
    onObservations: async (rows) => { batch += 1; return batch === 1 ? 0 : rows.length; },
  });

  // 210 readings in batches of 100, 100 and 10. The lost one held lobbies 0-5
  // whole and two thirds of lobby 6.
  assert.equal(result.lobbies, 7);
  assert.equal(result.finished, false);
});

test("PUBG refusing most player reads leaves the day open", async () => {
  let reads = 0;
  const api = fakeApi({
    matchTypes: competitive(7),
    fail: (url) => {
      if (!url.includes("/ranked")) return null;
      reads += 1;
      return reads > 30 ? { status: 503, headers: new Map(), json: async () => ({}) } : null;
    },
  });
  const result = await run(api, { onObservations: keepAll });

  assert.equal(result.lobbies, 2);
  assert.equal(result.finished, false);
});

// Every lobby has a row then, whatever the share.
test("PUBG refusing reads here and there leaves the day open once most of a draw is missing", async () => {
  const refusing = (outOfFive) => {
    let reads = 0;
    return fakeApi({
      matchTypes: competitive(10),
      fail: (url) => {
        if (!url.includes("/ranked")) return null;
        reads += 1;
        return reads % 5 < outOfFive ? { status: 503, headers: new Map(), json: async () => ({}) } : null;
      },
    });
  };

  const most = await run(refusing(3), { onObservations: keepAll });
  assert.equal(most.stored, 60);
  assert.equal(most.lobbies, 0);
  assert.equal(most.finished, false);

  const some = await run(refusing(2), { onObservations: keepAll });
  assert.equal(some.stored, 90);
  assert.equal(some.lobbies, 10);
  assert.equal(some.finished, true);
});

// An unreadable match may have been a ranked one, so the lobbies we know about
// are not all there were.
test("many matches that would not load leave the day open", async () => {
  const lost = (share) => fakeApi({
    matchTypes: competitive(20),
    fail: (url) => (Number(url.match(/match-(\d+)$/)?.[1] ?? 99) < share ? { status: 503, headers: new Map() } : null),
  });

  assert.equal((await run(lost(3), { onObservations: keepAll })).finished, false);
  assert.equal((await run(lost(2), { onObservations: keepAll })).finished, true);
});

// PUBG always drops a few calls. Waiting for the very last lobby would keep the
// day open for good and hold up the ones behind it.
test("one lobby in twenty lost to failed calls does not keep the day open", async () => {
  const api = fakeApi({
    matchTypes: competitive(20),
    fail: (url) => (/account\.0+\d{1,2}\/.*ranked/.test(url) ? { status: 500, headers: new Map() } : null),
  });
  const result = await run(api, { onObservations: keepAll });

  assert.equal(result.lobbies, 19);
  assert.equal(result.finished, true);
});

test("a run that gave up early leaves the day open", async () => {
  const api = fakeApi({ matchTypes: competitive(3) });
  const result = await run(api, { deadlineMs: 1, onObservations: keepAll });

  assert.equal(result.aborted, true);
  assert.equal(result.finished, false);
});

test("a sample with no ranked lobby in it finishes nothing", async () => {
  const api = fakeApi({ matchTypes: ["official", "airoyale"] });
  const result = await run(api, { onObservations: keepAll });

  assert.equal(result.skipped, false);
  assert.equal(result.finished, false);
});

// The busiest days come right after a reset. One lobby too many used to end the
// run before its first player read, and the next run did the same.
test("a day with more lobbies than the time allows is read in part, not given up", async () => {
  let clock = 0;
  const api = fakeApi({ matchTypes: competitive(320) });
  const result = await run(api, {
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
    deadlineMs: 80 * 60_000,
    onObservations: keepAll,
  });

  assert.equal(result.aborted, false);
  assert.equal(result.rankedMatches, 320);
  assert.equal(result.lobbies, 264, "nine tenths of what 80 minutes hold");
  assert.equal(result.stored, 264 * 15, "whole lobbies, not a cut through all of them");
  assert.equal(result.finished, true, "the part it set out to read is all there");
  const last = Math.max(...lobbiesRead(api).map((id) => Number(id.slice("match-".length))));
  assert.ok(last >= 264, "took the head of the list instead of a random part");
});

// What a day needs is measured by a whole run. A run that lost its time on slow
// match reads used to settle for the little that still fitted in, and no later
// run looked at that day again.
test("a run short of time leaves the day open", async () => {
  let clock = 0;
  const api = fakeApi({ matchTypes: competitive(126) });
  const result = await run(api, {
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
    fetch: async (url) => {
      if (url.includes("/matches/")) clock += 30_000;
      return api.fetch(url);
    },
    deadlineMs: 80 * 60_000,
    onObservations: keepAll,
  });

  assert.equal(result.lobbies, 56, "what the 17 minutes left could hold");
  assert.equal(result.aborted, false);
  assert.equal(result.finished, false);
});

// --- a sample that does not fit its season ---
//
// The season of a sample day comes from a date typed by hand. When that date was
// wrong, both times, nobody in the sample had a tier; on a real day at least
// nineteen in twenty do.

const unplaced = (share) => (url) => (Number(url.match(/account\.0*(\d+)\//)?.[1] ?? 0) % 100 < share * 100 ? null : "gold");

test("a day where most players have no tier is not stored", async () => {
  const api = fakeApi({ matchTypes: competitive(20), ranked: () => null });
  const batches = [];
  const result = await run(api, { onObservations: async (rows) => { batches.push(rows); return rows.length; } });

  assert.deepEqual(batches, [], "rows went into the table before the check");
  assert.equal(result.refused, true);
  assert.equal(result.skipped, true);
  assert.equal(result.finished, false);
  assert.equal(result.stored, 0);
  assert.match(result.skipReason, /no tier/);
  assert.equal(api.asked.filter((u) => u.includes("/ranked")).length, FLUSH_EVERY, "and the rest of the day costs no quota");
});

test("a small day is checked too, at its only write", async () => {
  const api = fakeApi({ matchTypes: competitive(3), ranked: () => null });
  const batches = [];
  const result = await run(api, { onObservations: async (rows) => { batches.push(rows); return rows.length; } });

  assert.deepEqual(batches, []);
  assert.equal(result.refused, true);
});

test("a real opening day, with a few players still unplaced, is stored", async () => {
  const api = fakeApi({ matchTypes: competitive(20), ranked: unplaced(0.1) });
  const result = await run(api, { onObservations: keepAll });

  assert.equal(result.refused, false);
  assert.equal(result.stored, 300);
});

// Only the first batch is judged: by then the day is known to fit its season.
test("a late run of unplaced players does not undo a day already under way", async () => {
  let reads = 0;
  const api = fakeApi({ matchTypes: competitive(20), ranked: () => { reads += 1; return reads > 100 ? null : "gold"; } });
  const result = await run(api, { onObservations: keepAll });

  assert.equal(result.refused, false);
  assert.equal(result.stored, 300);
});

// A handful of answers from a run PUBG mostly refused says nothing either way.
test("a few unplaced readings are too little to refuse a day", async () => {
  let reads = 0;
  const api = fakeApi({
    matchTypes: competitive(7),
    ranked: () => null,
    fail: (url) => {
      if (!url.includes("/ranked")) return null;
      reads += 1;
      return reads > 5 ? { status: 503, headers: new Map() } : null;
    },
  });
  const result = await run(api, { onObservations: keepAll });

  assert.equal(result.refused, false);
  assert.equal(result.stored, 5);
  assert.equal(result.finished, false);
});

// --- which day a run reads ---
//
// PUBG still serves buckets four days old. A run used to ask for the day two
// back and nothing else, so a schedule that slipped past midnight UTC lost the
// day in between.

const RUN_AT = at("2026-12-04T01:02:00Z");
const D4 = "2026-11-30";
const D3 = "2026-12-01";
const D2 = "2026-12-02";

const runNext = (api, over = {}) =>
  collectNext({
    shard: "steam",
    seasonId: SEASON,
    seasonFor: () => SEASON,
    apiKey: "k",
    fetch: api.fetch,
    sleep: async () => {},
    now: () => RUN_AT,
    deadlineMs: 90 * 60_000,
    onObservations: keepAll,
    ...over,
  });

const daysAsked = (api) =>
  api.asked.filter((u) => u.includes("/samples")).map((u) => decodeURIComponent(u).match(/=(\d{4}-\d{2}-\d{2})T/)[1]);

test("reads the oldest day in reach that is not finished", async () => {
  const api = fakeApi({ matchTypes: competitive(2), servesAskedDay: true });
  const result = await runNext(api, { closedDays: async () => [D4] });

  assert.equal(result.windowDate, D3, "the day the late schedule jumped over");
  assert.equal(result.stored, 30);
  assert.deepEqual(daysAsked(api), [D3], "one run reads one day");
});

test("asks the ledger about the three days in reach, oldest first", async () => {
  const seen = [];
  await runNext(fakeApi({ servesAskedDay: true }), { closedDays: async (days) => { seen.push(days); return days; } });
  assert.deepEqual(seen, [[D4, D3, D2]]);
});

test("spends no call when every day in reach is finished", async () => {
  const api = fakeApi({ matchTypes: competitive(2), servesAskedDay: true });
  const result = await runNext(api, { closedDays: async (days) => days });

  assert.deepEqual(api.asked, []);
  assert.equal(result.skipped, true);
  assert.equal(result.windowDate, D2, "the job fails on a run that names no window");
  assert.match(result.skipReason, /nothing in reach/);
  assert.equal(result.calls, 0);
});

// Days stored before the ledger existed have rows and no ledger row.
test("a complete day the ledger does not know costs one metered call and is written down", async () => {
  const api = fakeApi({ matchTypes: competitive(3), servesAskedDay: true });
  const closed = [];
  const result = await runNext(api, {
    closedDays: async () => [],
    lobbiesHeld: async (day) => (day === D2 ? [] : read(api.ids)),
    closeDay: async (day) => closed.push(day),
  });

  assert.deepEqual(daysAsked(api), [D4, D3, D2], "and leaves the run free for the next day");
  assert.equal(result.windowDate, D2);
  assert.equal(result.stored, 45);
  assert.equal(result.calls, 3 + 45, "every sample asked for is counted");
  assert.deepEqual(closed.map((day) => day.windowDate), [D4, D3, D2]);
  assert.deepEqual(closed[0], { windowDate: D4, seasonId: SEASON, lobbies: 3, refused: false });
});

test("a day that is not finished is not written down", async () => {
  const api = fakeApi({ matchTypes: competitive(3), servesAskedDay: true });
  const closed = [];
  const result = await runNext(api, { onObservations: async () => 0, closeDay: async (day) => closed.push(day) });

  assert.equal(result.finished, false);
  assert.deepEqual(closed, []);
});

test("passes over a day no season owns without asking PUBG for it", async () => {
  const api = fakeApi({ matchTypes: competitive(1), servesAskedDay: true });
  const result = await runNext(api, { seasonFor: (day) => (day === D4 ? null : SEASON) });

  assert.equal(result.windowDate, D3);
  assert.deepEqual(daysAsked(api), [D3]);
});

test("a day PUBG will not serve does not hold up the ones behind it", async () => {
  const api = fakeApi({
    matchTypes: competitive(1),
    servesAskedDay: true,
    fail: (url) => (url.includes(D4) ? { status: 404, headers: new Map(), json: async () => ({}) } : null),
  });
  const result = await runNext(api);

  assert.equal(result.windowDate, D3);
  assert.equal(result.stored, 15);
});

test("a run PUBG gave no sample at all says which day it last asked for", async () => {
  const api = fakeApi({
    servesAskedDay: true,
    fail: (url) => (url.includes("/samples") ? { status: 503, headers: new Map() } : null),
  });
  const result = await runNext(api);

  assert.equal(result.windowDate, null);
  assert.equal(result.skipReason, `PUBG did not serve the sample of ${D2}`);
  assert.equal(result.skipped, false);
});

test("a ledger that cannot be read opens every day, and one that cannot be written stops nothing", async () => {
  const api = fakeApi({ matchTypes: competitive(1), servesAskedDay: true });
  const result = await runNext(api, {
    closedDays: async () => { throw new Error("connection terminated unexpectedly"); },
    closeDay: async () => { throw new Error("connection terminated unexpectedly"); },
  });

  assert.equal(result.windowDate, D4);
  assert.equal(result.stored, 15);
});

// Read again two days later, more of these players would have placed in the new
// season and the wrong day would slip through. So it is written down at once,
// and the run stops there: the job has to fail and name the date.
test("a refused day is written down as refused and ends the run", async () => {
  const api = fakeApi({ matchTypes: competitive(3), servesAskedDay: true, ranked: () => null });
  const closed = [];
  const result = await runNext(api, { closeDay: async (day) => closed.push(day) });

  assert.equal(result.windowDate, D4);
  assert.equal(result.refused, true);
  assert.deepEqual(daysAsked(api), [D4]);
  assert.deepEqual(closed, [{ windowDate: D4, seasonId: SEASON, lobbies: 0, refused: true }]);
});

test("a run that is out of time stops classifying matches", async () => {
  let clock = RUN_AT;
  const api = fakeApi({ matchTypes: competitive(100), servesAskedDay: true });
  const result = await runNext(api, {
    now: () => clock,
    deadlineMs: 5 * 60_000,
    fetch: async (url) => {
      if (url.includes("/matches/")) clock += 60_000;
      return api.fetch(url);
    },
  });

  assert.equal(result.matchesSeen, 5);
  assert.equal(result.aborted, true);
  assert.equal(result.finished, false);

  // Even with every lobby it got to already stored: it did not see them all.
  clock = RUN_AT;
  const closed = [];
  await runNext(api, {
    now: () => clock,
    deadlineMs: 5 * 60_000,
    lobbiesHeld: async () => read(api.ids),
    closeDay: async (day) => closed.push(day),
    fetch: async (url) => {
      if (url.includes("/matches/")) clock += 60_000;
      return api.fetch(url);
    },
  });
  assert.deepEqual(closed, []);
});

test("the time spent checking earlier days comes off the run's deadline", async () => {
  let clock = RUN_AT;
  const api = fakeApi({ matchTypes: competitive(2), servesAskedDay: true });
  const result = await runNext(api, {
    now: () => clock,
    deadlineMs: 10 * 60_000,
    lobbiesHeld: async (day) => {
      if (day !== D4) return [];
      clock += 10 * 60_000;
      return read(api.ids);
    },
  });

  assert.equal(result.windowDate, D3);
  assert.equal(result.aborted, true, "the second day was given a fresh deadline");
});

test("what an earlier day left of the run is not what the next one needs", async () => {
  let clock = RUN_AT;
  const api = fakeApi({ matchTypes: competitive(126), servesAskedDay: true });
  const closed = [];
  const result = await runNext(api, {
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
    deadlineMs: 80 * 60_000,
    lobbiesHeld: async (day) => {
      if (day !== D4) return [];
      clock += 70 * 60_000;
      return read(api.ids);
    },
    closeDay: async (day) => closed.push(day.windowDate),
  });

  assert.equal(result.windowDate, D3);
  assert.ok(result.lobbies > 0 && result.lobbies < 40, `${result.lobbies} lobbies in ten minutes`);
  assert.deepEqual(closed, [D4]);
});

// --- which season the sample day is measured against ---
//
// The sample is two days old and the ladder being read is today's. Every day
// but two in a season those are the same season, and on the two around a reset
// they are not: tiers read out of a season that opened this morning, for
// players drawn from lobbies played under the last one, come back empty for
// all of them. The caller decides; the collector cannot, because it does not
// know the window date until PUBG answers.

test("stores the sample under the season the caller picks for that window", async () => {
  const api = fakeApi({ matchTypes: competitive(1) });
  const result = await run(api, { seasonId: "season-current", seasonFor: () => "season-before" });

  assert.equal(result.observations[0].seasonId, "season-before");
  assert.ok(
    api.asked.some((url) => url.includes("/seasons/season-before/ranked")),
    "the tier was read out of the wrong season's ladder",
  );
});

test("offers the window PUBG returned when it asks which season that is", async () => {
  const api = fakeApi({ matchTypes: competitive(1) });
  const seen = [];
  await run(api, { seasonFor: (windowDate) => { seen.push(windowDate); return SEASON; } });

  assert.deepEqual(seen, ["2026-08-30"]);
});

test("spends nothing on a sample day that belongs to no season", async () => {
  const api = fakeApi({ matchTypes: competitive(4) });
  const result = await run(api, { seasonFor: () => null });

  assert.equal(result.skipped, true);
  assert.equal(result.skipReason, "no season owns this window");
  assert.equal(result.windowDate, "2026-08-30", "the window still has to be reported");
  assert.equal(result.observations.length, 0);
  assert.equal(api.asked.filter((u) => u.includes("/matches/")).length, 0, "no match was classified");
  assert.equal(api.asked.filter((u) => u.includes("/ranked")).length, 0, "no player was read");
});

test("asks which lobbies are stored under the season it would store under", async () => {
  const api = fakeApi({ matchTypes: competitive(1) });
  const seen = [];
  await run(api, {
    seasonId: "season-current",
    seasonFor: () => "season-before",
    lobbiesHeld: async (windowDate, seasonId) => { seen.push({ windowDate, seasonId }); return []; },
  });

  assert.deepEqual(seen, [{ windowDate: "2026-08-30", seasonId: "season-before" }]);
});

// Losing a day because the database blinked is worse than reading it twice.
test("a store that cannot say what it holds lets the run go ahead", async () => {
  const api = fakeApi({ matchTypes: competitive(2) });
  const result = await run(api, {
    lobbiesHeld: async () => { throw new Error("connection terminated unexpectedly"); },
  });

  assert.equal(result.skipped, false);
  assert.equal(result.observations.length, 30);
});

// PUBG lists every ranked mode, including ones the player never queued, and the
// order is its own. Reading whichever came first files a Diamond player as
// unranked -- and /samples only serves recent days, so it cannot be repaired.
test("reads the tier from a mode that was played, not from whichever came first", async () => {
  const api = fakeApi({
    matchTypes: ["competitive"],
    rankedStats: () => ({
      "solo-fpp": { roundsPlayed: 0, currentTier: { tier: "", subTier: "" }, currentRankPoint: 0 },
      "squad-fpp": { roundsPlayed: 31, currentTier: { tier: "Diamond", subTier: "3" }, currentRankPoint: 3900 },
    }),
  });
  const result = await run(api);

  assert.equal(result.observations[0].tier, "diamond");
  assert.equal(result.observations[0].subTier, 3);
  assert.equal(result.observations[0].rankPoint, 3900);
});

test("falls back to a mode that carries a tier when no mode reports rounds", async () => {
  const api = fakeApi({
    matchTypes: ["competitive"],
    rankedStats: () => ({
      "solo-fpp": { currentTier: { tier: "", subTier: "" }, currentRankPoint: 0 },
      "squad-fpp": { currentTier: { tier: "Master", subTier: "1" }, currentRankPoint: 4600 },
    }),
  });
  const result = await run(api);

  assert.equal(result.observations[0].tier, "master");
});

test("a player whose every mode is an empty shell keeps a null tier", async () => {
  const api = fakeApi({
    matchTypes: ["competitive"],
    rankedStats: () => ({
      "solo-fpp": { roundsPlayed: 0, currentTier: { tier: "", subTier: "" }, currentRankPoint: 0 },
      "duo-fpp": { roundsPlayed: 0, currentTier: { tier: "", subTier: "" }, currentRankPoint: 0 },
    }),
  });
  const result = await run(api);

  assert.equal(result.observations[0].tier, null);
  assert.equal(result.observations.length, 15);
});

test("the drawn player's performance reaches the observation", async () => {
  const api = fakeApi({
    matchTypes: ["competitive"],
    stats: () => ({
      damageDealt: 217.4, kills: 3, timeSurvived: 1145.6, winPlace: 4,
      headshotKills: 1, assists: 2, DBNOs: 3, revives: 0,
      walkDistance: 1820.2, rideDistance: 640.9,
    }),
  });
  const result = await run(api, { perMatch: 1 });

  const [observation] = result.observations;
  assert.equal(observation.damageDealt, 217);
  assert.equal(observation.kills, 3);
  assert.equal(observation.timeSurvived, 1146);
  assert.equal(observation.winPlace, 4);
  assert.equal(observation.rosterCount, 16);
  assert.equal(observation.mapName, "Baltic_Main");
  assert.equal(observation.matchDuration, 1834);
  assert.equal(observation.tier, "gold");
});

// Absence is not zero, all the way down the pipe.
test("a participant PUBG reported nothing for stores nulls", async () => {
  const api = fakeApi({ matchTypes: ["competitive"], stats: () => ({}) });
  const [observation] = (await run(api, { perMatch: 1 })).observations;
  assert.equal(observation.damageDealt, null);
  assert.equal(observation.kills, null);
  assert.equal(observation.winPlace, null);
  // The match-level fields are still known.
  assert.equal(observation.rosterCount, 16);
});

test("the mode the tier was read from is recorded, even when the match is another mode", async () => {
  const api = fakeApi({
    matchTypes: ["competitive"],
    gameMode: "squad",
    // The player has only ever queued ranked squad-fpp.
    rankedStats: () => ({
      "squad-fpp": { roundsPlayed: 40, currentTier: { tier: "Gold", subTier: "2" }, currentRankPoint: 1960 },
    }),
  });
  const [observation] = (await run(api, { perMatch: 1 })).observations;
  assert.equal(observation.gameMode, "squad");
  assert.equal(observation.tierMode, "squad-fpp");
  // Still Gold -- keying the tier to the match's mode is what would file this
  // player as unranked.
  assert.equal(observation.tier, "gold");
  // One played mode has nothing to disagree with.
  assert.equal(observation.tierModeConflict, null);
});

test("two played modes that agree are recorded as no conflict", async () => {
  const api = fakeApi({
    matchTypes: ["competitive"],
    rankedStats: () => ({
      "duo-fpp": { roundsPlayed: 28, currentTier: { tier: "Platinum", subTier: "4" }, currentRankPoint: 2276 },
      "squad-fpp": { roundsPlayed: 14, currentTier: { tier: "Platinum", subTier: "4" }, currentRankPoint: 2276 },
    }),
  });
  const [observation] = (await run(api, { perMatch: 1 })).observations;
  assert.equal(observation.tierModeConflict, false);
});

// The shape this column exists to catch. If it ever appears in the live data,
// the unified-RP assumption above has stopped holding.
test("two played modes that disagree are recorded as a conflict", async () => {
  const api = fakeApi({
    matchTypes: ["competitive"],
    rankedStats: () => ({
      squad: { roundsPlayed: 30, currentTier: { tier: "Gold", subTier: "2" }, currentRankPoint: 1960 },
      "squad-fpp": { roundsPlayed: 12, currentTier: { tier: "Platinum", subTier: "4" }, currentRankPoint: 2276 },
    }),
  });
  const [observation] = (await run(api, { perMatch: 1 })).observations;
  assert.equal(observation.tierModeConflict, true);
});

// Node's fetch REJECTS on a socket or DNS error rather than answering non-200,
// so an unguarded call throws out of the run and discards the hour of quota
// that produced everything before it.
test("a player lookup that rejects once is retried rather than lost", async () => {
  let thrown = false;
  const api = fakeApi({
    matchTypes: ["competitive"],
    fail: (url) => {
      if (!url.includes("/ranked") || thrown) return null;
      thrown = true;
      throw new TypeError("fetch failed");
    },
  });
  const result = await run(api);

  assert.equal(result.playersFailed, 0);
  assert.equal(result.observations.length, 15);
});

test("a player lookup that keeps rejecting is counted, not fatal", async () => {
  let doomed = null;
  const api = fakeApi({
    matchTypes: ["competitive"],
    fail: (url) => {
      if (!url.includes("/ranked")) return null;
      if (doomed === null) doomed = url;
      if (url !== doomed) return null;
      throw new TypeError("fetch failed");
    },
  });
  const result = await run(api);

  assert.equal(result.playersFailed, 1);
  assert.equal(result.observations.length, 14);
});

test("a match classification that rejects is counted, not fatal", async () => {
  const api = fakeApi({
    matchTypes: ["competitive", "competitive"],
    fail: (url) => {
      if (!url.includes("match-0")) return null;
      throw new TypeError("fetch failed");
    },
  });
  const result = await run(api);

  assert.equal(result.matchesSeen, 2);
  assert.equal(result.matchesFailed, 1);
  assert.equal(result.rankedMatches, 1);
});

test("a request PUBG never answers is given up", { timeout: 5_000 }, async () => {
  const api = fakeApi({ matchTypes: competitive(2) });
  const unanswered = (signal) => new Promise((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason));
  });
  const result = await run(api, {
    answerWithinMs: 5,
    fetch: (url, { signal }) => (/match-0$|account\.0*1\d\d\//.test(url) ? unanswered(signal) : api.fetch(url)),
  });

  assert.equal(result.matchesFailed, 1);
  assert.equal(result.rankedMatches, 1);
  assert.equal(result.playersFailed, 15);
});

test("a body that will not parse is counted, not fatal", async () => {
  let thrown = false;
  const api = fakeApi({
    matchTypes: ["competitive"],
    fail: (url) => {
      if (!url.includes("/ranked") || thrown) return null;
      thrown = true;
      return { status: 200, headers: new Map(), json: async () => { throw new SyntaxError("Unexpected token <"); } };
    },
  });
  const result = await run(api);

  assert.equal(result.playersFailed, 1);
  assert.equal(result.observations.length, 14);
});

test("a sample that rejects ends the run cleanly rather than throwing", async () => {
  const api = fakeApi({
    matchTypes: ["competitive"],
    fail: (url) => {
      if (!url.includes("/samples")) return null;
      throw new TypeError("fetch failed");
    },
  });
  const result = await run(api);

  assert.equal(result.matchesFailed, 1);
  assert.equal(result.observations.length, 0);
});
