import { buildTracks, sampleTracks, STATE } from "./replayTracks";

const player = (over = {}) => ({
  name: "P", accountId: "a.p", teamId: 1, isFocal: false,
  positions: [{ t: 0, x: 0, y: 0 }, { t: 10, x: 100, y: 200 }],
  deathTime: null, dropTime: null, ...over,
});

test("lerps mid-segment", () => {
  const tracks = sampleTracks(buildTracks([player()]), 5);
  expect(tracks.outX[0]).toBeCloseTo(50, 4);
  expect(tracks.outY[0]).toBeCloseTo(100, 4);
  expect(tracks.outState[0]).toBe(STATE.ALIVE);
});

test("holds the first and last sample instead of vanishing", () => {
  const tracks = buildTracks([player()]);
  sampleTracks(tracks, -50);
  expect(tracks.outX[0]).toBe(0);
  expect(tracks.outState[0]).toBe(STATE.ALIVE);
  sampleTracks(tracks, 9999);
  expect(tracks.outX[0]).toBeCloseTo(100, 4);
});

test("marks a player dead after deathTime but keeps their last position", () => {
  const tracks = sampleTracks(buildTracks([player({ deathTime: 4 })]), 6);
  expect(tracks.outState[0]).toBe(STATE.DEAD);
  expect(tracks.outX[0]).toBeCloseTo(40, 4);
});

test("marks a player absent before dropTime", () => {
  const tracks = buildTracks([player({ dropTime: 5 })]);
  sampleTracks(tracks, 4);
  expect(tracks.outState[0]).toBe(STATE.ABSENT);
  sampleTracks(tracks, 5);
  expect(tracks.outState[0]).toBe(STATE.ALIVE);
});

test("a player with no samples is always absent", () => {
  const tracks = sampleTracks(buildTracks([player({ positions: [] })]), 5);
  expect(tracks.outState[0]).toBe(STATE.ABSENT);
});

test("lerps a long track at known checkpoints", () => {
  const positions = Array.from({ length: 20 }, (_, i) => ({ t: i * 10, x: i * 100, y: i * 50 }));
  const tracks = buildTracks([player({ positions })]);
  for (const [at, x, y] of [[0, 0, 0], [5, 50, 25], [95, 950, 475], [190, 1900, 950]]) {
    sampleTracks(tracks, at);
    expect(tracks.outX[0]).toBeCloseTo(x, 3);
    expect(tracks.outY[0]).toBeCloseTo(y, 3);
  }
});

test("allocates nothing per sample call", () => {
  const tracks = buildTracks([player(), player({ accountId: "a.q" })]);
  const x = tracks.outX;
  sampleTracks(tracks, 3);
  sampleTracks(tracks, 7);
  expect(tracks.outX).toBe(x);
});

// --- health and state flags carried alongside the position track ---------
// Both are discrete: health is a 10 s snapshot, and you are either in a vehicle
// or not. Interpolating either would invent readings the telemetry never made,
// so both step-hold the last sample at or before the requested time.

const rich = (over = {}) => ({
  name: "R", accountId: "a.r", teamId: 2, isFocal: false,
  positions: [
    { t: 0, x: 0, y: 0, h: 100, f: 0 },
    { t: 10, x: 100, y: 200, h: 50, f: 1 },
    { t: 20, x: 200, y: 400, h: 30, f: 3 },
  ],
  deathTime: null, dropTime: null, ...over,
});

test("carries health and flags off the decoded samples", () => {
  const tracks = buildTracks([rich()]);
  expect(Array.from(tracks.H[0])).toEqual([100, 50, 30]);
  expect(Array.from(tracks.F[0])).toEqual([0, 1, 3]);
});

test("defaults health to 100 and flags to 0 on a legacy track", () => {
  const tracks = sampleTracks(buildTracks([player()]), 5);
  expect(tracks.outH[0]).toBe(100);
  expect(tracks.outF[0]).toBe(0);
});

test("step-holds health instead of lerping it", () => {
  const tracks = buildTracks([rich()]);
  sampleTracks(tracks, 5);
  // Position is halfway between the samples, but health is not 75.
  expect(tracks.outX[0]).toBeCloseTo(50, 4);
  expect(tracks.outH[0]).toBe(100);
  sampleTracks(tracks, 10);
  expect(tracks.outH[0]).toBe(50);
  sampleTracks(tracks, 19);
  expect(tracks.outH[0]).toBe(50);
  sampleTracks(tracks, 20);
  expect(tracks.outH[0]).toBe(30);
});

test("step-holds the flag mask", () => {
  const tracks = buildTracks([rich()]);
  sampleTracks(tracks, 9);
  expect(tracks.outF[0]).toBe(0);
  sampleTracks(tracks, 11);
  expect(tracks.outF[0]).toBe(1);
  sampleTracks(tracks, 25);
  expect(tracks.outF[0]).toBe(3);
});

test("freezes health at deathTime like the position does", () => {
  const tracks = sampleTracks(buildTracks([rich({ deathTime: 12 })]), 30);
  expect(tracks.outState[0]).toBe(STATE.DEAD);
  expect(tracks.outH[0]).toBe(50);
});

test("clamps health and flags to the ends of the track", () => {
  const tracks = buildTracks([rich()]);
  sampleTracks(tracks, -50);
  expect(tracks.outH[0]).toBe(100);
  sampleTracks(tracks, 9999);
  expect(tracks.outH[0]).toBe(30);
  expect(tracks.outF[0]).toBe(3);
});

test("keeps health and flag buffers stable across sample calls", () => {
  const tracks = buildTracks([rich()]);
  const h = tracks.outH;
  sampleTracks(tracks, 3);
  sampleTracks(tracks, 15);
  expect(tracks.outH).toBe(h);
});

// --- movement heading -------------------------------------------------------
// Telemetry carries no facing angle, so a marker cannot show where a player is
// looking. It can show where they are GOING, from the track itself, which is
// what makes a map of sixty dots readable: you can see who is pushing where.

const walker = (positions, over = {}) => ({
  name: "W", accountId: "a.w", teamId: 1, isFocal: false,
  positions, deathTime: null, dropTime: null, ...over,
});

test("heading points along the segment the player is crossing", () => {
  const tracks = buildTracks([walker([
    { t: 0, x: 1000, y: 1000 },
    { t: 10, x: 1100, y: 1000 },   // due east
    { t: 20, x: 1100, y: 1100 },   // due south (world y grows downward)
  ])]);
  sampleTracks(tracks, 5);
  expect(tracks.outAngle[0]).toBeCloseTo(0, 4);
  expect(tracks.outMoving[0]).toBe(1);
  sampleTracks(tracks, 15);
  expect(tracks.outAngle[0]).toBeCloseTo(Math.PI / 2, 4);
});

test("a stationary player has no heading, rather than a stale one", () => {
  const tracks = buildTracks([walker([
    { t: 0, x: 1000, y: 1000 },
    { t: 10, x: 1100, y: 1000 },
    { t: 20, x: 1100, y: 1000 },   // stopped
  ])]);
  sampleTracks(tracks, 5);
  expect(tracks.outMoving[0]).toBe(1);
  const moving = tracks.outAngle[0];
  sampleTracks(tracks, 15);
  expect(tracks.outMoving[0]).toBe(0);
  // The angle is held rather than reset, so a marker that stops does not snap
  // to east; it just stops being drawn as an arrow.
  expect(tracks.outAngle[0]).toBeCloseTo(moving, 4);
});

test("heading holds at both ends of the track instead of vanishing", () => {
  const tracks = buildTracks([walker([
    { t: 10, x: 1000, y: 1000 },
    { t: 20, x: 1000, y: 900 },    // due north
  ])]);
  sampleTracks(tracks, 0);
  expect(tracks.outAngle[0]).toBeCloseTo(-Math.PI / 2, 4);
  sampleTracks(tracks, 999);
  expect(tracks.outAngle[0]).toBeCloseTo(-Math.PI / 2, 4);
});

test("a one-sample track is never treated as moving", () => {
  const tracks = sampleTracks(buildTracks([walker([{ t: 0, x: 1000, y: 1000 }])]), 5);
  expect(tracks.outMoving[0]).toBe(0);
});

test("heading buffers are typed and stable across calls", () => {
  const tracks = buildTracks([walker([{ t: 0, x: 0, y: 0 }, { t: 10, x: 50, y: 0 }])]);
  const a = tracks.outAngle;
  sampleTracks(tracks, 3);
  sampleTracks(tracks, 7);
  expect(tracks.outAngle).toBe(a);
});

test("a stopped player's heading does not depend on having played through", () => {
  // Everything else here is cursor-free so that scrubbing backwards gives the
  // same answer as playing forwards. A held angle that only existed if you had
  // already sampled the earlier segment would break exactly that.
  const stopped = [
    { t: 0, x: 1000, y: 1000 },
    { t: 10, x: 1000, y: 1200 },   // drove south
    { t: 20, x: 1000, y: 1200 },   // parked
    { t: 30, x: 1000, y: 1200 },
  ];
  const fresh = buildTracks([walker(stopped)]);
  sampleTracks(fresh, 25);          // first ever sample, mid-park
  expect(fresh.outMoving[0]).toBe(0);
  expect(fresh.outAngle[0]).toBeCloseTo(Math.PI / 2, 4);

  // And playing through to the same instant agrees.
  const played = buildTracks([walker(stopped)]);
  for (const t of [0, 5, 10, 15, 20, 25]) sampleTracks(played, t);
  expect(played.outAngle[0]).toBeCloseTo(fresh.outAngle[0], 6);
});

test("a player who never moves has no heading at all", () => {
  const tracks = sampleTracks(buildTracks([walker([
    { t: 0, x: 1000, y: 1000 },
    { t: 10, x: 1000, y: 1000 },
  ])]), 5);
  expect(tracks.outMoving[0]).toBe(0);
  expect(tracks.outAngle[0]).toBe(0);
});

// --- under canopy -----------------------------------------------------------
// Every player in every match spends the opening seconds falling, so this is
// not an edge case: measured at 5% of all position samples across 8 matches.

const jumper = (over = {}) => ({
  name: "J", accountId: "a.j", teamId: 1, isFocal: false,
  positions: [
    { t: 0, x: 1000, y: 1000, h: 100, f: 0 },
    { t: 60, x: 2000, y: 2000, h: 100, f: 0 },
    { t: 120, x: 2100, y: 2000, h: 100, f: 0 },
  ],
  dropTime: 10, landTime: 50, deathTime: null, ...over,
});

test("a player is under canopy between leaving the plane and touching down", () => {
  const tracks = buildTracks([jumper()]);
  sampleTracks(tracks, 30);
  expect(tracks.outFalling[0]).toBe(1);
  sampleTracks(tracks, 50);
  expect(tracks.outFalling[0]).toBe(0);
  sampleTracks(tracks, 90);
  expect(tracks.outFalling[0]).toBe(0);
});

test("a player is not under canopy before they jump", () => {
  const tracks = sampleTracks(buildTracks([jumper()]), 5);
  // They are ABSENT then, but the flag must not claim otherwise either.
  expect(tracks.outFalling[0]).toBe(0);
});

test("a payload with no landing time never reports a canopy", () => {
  // Legacy payloads carry no landTime, and a missing one must read as "not
  // falling" rather than as "falling forever".
  const tracks = buildTracks([jumper({ landTime: null })]);
  for (const t of [15, 30, 400]) {
    sampleTracks(tracks, t);
    expect(tracks.outFalling[0]).toBe(0);
  }
});

// --- deaths a player comes back from ----------------------------------------

const recalled = (over = {}) => ({
  name: "R", accountId: "a.r", teamId: 1, isFocal: false,
  positions: [
    { t: 0, x: 0, y: 0, h: 100, f: 0 },
    { t: 10, x: 100, y: 0, h: 80, f: 0 },
    { t: 14, x: 140, y: 0, h: 0, f: 0 },
    { t: 60, x: 5000, y: 3000, h: 100, f: 0 },
    { t: 70, x: 5000, y: 3100, h: 90, f: 0 },
    { t: 75, x: 5000, y: 3150, h: 0, f: 0 },
  ],
  out: [[14, 55]], deathTime: 75, dropTime: null, ...over,
});

test("a recalled player lies where he fell until he is back, then plays on", () => {
  const tracks = buildTracks([recalled()]);
  const at = (t) => {
    sampleTracks(tracks, t);
    return [tracks.outState[0], tracks.outX[0], tracks.outY[0]];
  };
  expect(at(12)).toEqual([STATE.ALIVE, 120, 0]);
  expect(at(14)).toEqual([STATE.DEAD, 140, 0]);
  expect(at(40)).toEqual([STATE.DEAD, 140, 0]);
  expect(at(54.9)).toEqual([STATE.DEAD, 140, 0]);
  // Back at 55, first seen at 60: he waits at that spot rather than gliding to it.
  expect(at(55)).toEqual([STATE.ALIVE, 5000, 3000]);
  expect(at(65)).toEqual([STATE.ALIVE, 5000, 3050]);
  expect(at(75)).toEqual([STATE.DEAD, 5000, 3150]);
  expect(at(900)).toEqual([STATE.DEAD, 5000, 3150]);
  // Scrubbing back gives the same answers as playing through.
  expect(at(40)).toEqual([STATE.DEAD, 140, 0]);
  expect(at(5)).toEqual([STATE.ALIVE, 50, 0]);
});

test("a recalled player who survives is alive to the end", () => {
  const positions = recalled().positions.slice(0, 5);
  const tracks = sampleTracks(buildTracks([recalled({ positions, deathTime: null })]), 900);
  expect(tracks.outState[0]).toBe(STATE.ALIVE);
  expect([tracks.outX[0], tracks.outY[0]]).toEqual([5000, 3100]);
});

test("says which death a body on the map belongs to", () => {
  const tracks = buildTracks([recalled()]);
  const died = (t) => { sampleTracks(tracks, t); return tracks.outDied[0]; };
  expect(died(5)).toBeNaN();
  expect(died(30)).toBe(14);
  expect(died(60)).toBeNaN();
  expect(died(80)).toBe(75);
});

test("health and heading never reach across the time a player was out", () => {
  const tracks = buildTracks([recalled()]);
  sampleTracks(tracks, 57);
  expect(tracks.outH[0]).toBe(100);
  // South, the way he goes once he is back, and not towards the place he comes back to.
  expect(tracks.outAngle[0]).toBeCloseTo(Math.PI / 2, 4);
  const parked = [
    { t: 0, x: 0, y: 0 }, { t: 10, x: 100, y: 0 },
    { t: 60, x: 5000, y: 3000 }, { t: 70, x: 5000, y: 3000 },
  ];
  const still = sampleTracks(buildTracks([recalled({ positions: parked, out: [[10, 60]], deathTime: null })]), 65);
  expect(still.outMoving[0]).toBe(0);
  expect(still.outAngle[0]).toBeCloseTo(0, 4);
});

test("samples sent while a player was out are ignored", () => {
  const noisy = recalled();
  noisy.positions.splice(3, 0, { t: 24, x: 140, y: 0, h: 0, f: 0 }, { t: 34, x: 900, y: 900, h: 0, f: 0 });
  const tracks = buildTracks([noisy]);
  sampleTracks(tracks, 40);
  expect([tracks.outX[0], tracks.outY[0]]).toEqual([140, 0]);
  sampleTracks(tracks, 56);
  expect([tracks.outX[0], tracks.outY[0]]).toEqual([5000, 3000]);
});

test("a death with no sample of its own leaves him at the last place he was seen", () => {
  const positions = recalled().positions.filter((p) => p.t !== 14);
  const tracks = buildTracks([recalled({ positions })]);
  for (const t of [12, 14, 40]) {
    sampleTracks(tracks, t);
    expect([tracks.outX[0], tracks.outY[0]]).toEqual([100, 0]);
  }
});

test("two deaths in a row are two separate absences", () => {
  const positions = [
    { t: 0, x: 0, y: 0 }, { t: 10, x: 10, y: 0 },
    { t: 40, x: 2000, y: 0 }, { t: 50, x: 2010, y: 0 },
    { t: 90, x: 4000, y: 0 }, { t: 100, x: 4010, y: 0 },
  ];
  const tracks = buildTracks([recalled({ positions, out: [[10, 40], [50, 90]], deathTime: null })]);
  const seen = [5, 20, 45, 60, 95].map((t) => { sampleTracks(tracks, t); return [tracks.outState[0], tracks.outX[0]]; });
  expect(seen).toEqual([
    [STATE.ALIVE, 5], [STATE.DEAD, 10], [STATE.ALIVE, 2005], [STATE.DEAD, 2010], [STATE.ALIVE, 4005],
  ]);
});

test("a player who is back but not seen again yet is not drawn anywhere", () => {
  const positions = recalled().positions.slice(0, 3);
  const tracks = sampleTracks(buildTracks([recalled({ positions, deathTime: null })]), 56);
  expect(tracks.outState[0]).toBe(STATE.ABSENT);
});

test("the second of the death already counts as dead", () => {
  // The scrubber stops at the last event, so a kill in the last second would otherwise never show.
  const tracks = sampleTracks(buildTracks([player({ deathTime: 10 })]), 10);
  expect(tracks.outState[0]).toBe(STATE.DEAD);
  sampleTracks(tracks, 9.9);
  expect(tracks.outState[0]).toBe(STATE.ALIVE);
});
