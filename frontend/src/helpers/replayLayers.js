// Every rendering DECISION for the replay overlays, as pure functions.
//
// The canvas layer above this file is untestable (jsdom has no canvas and no
// Path2D), so anything it decides for itself ships unpinned -- that is how a
// nominal 5 px marker once drew at 3.1 px. So the rule is: this module answers
// "what and where", the canvas code only translates the answer into ctx calls.
//
// Coordinates are whole METRES throughout, exactly as the payload ships them,
// and are never scaled here. Times are in-game seconds.
//
// Hot path: these run inside a requestAnimationFrame loop with up to 62 players
// and hundreds of shots, so the `out`-taking functions fill a caller-owned array
// and mutate the entry objects already in it rather than allocating per frame
// (the same discipline as pruneFlashes in replayEvents.js).

const asArray = (value) => (Array.isArray(value) ? value : []);

const isNum = (value) => typeof value === "number" && Number.isFinite(value);

const optionsOf = (options) => (options && typeof options === "object" ? options : {});

const numberOption = (value, fallback) => (isNum(value) ? value : fallback);

// ------------------------------------------------------------- shot window

const SHOT_COLUMNS = ["t", "ax", "ay", "vx", "vy"];

// The payload ships shots column-packed, but decodeReplay (replayModel.js) hands
// the rest of the app the decoded array-of-objects shape, so both are accepted:
// a window that silently drew nothing would be exactly the class of bug this
// module exists to prevent.
const toColumns = (shots) => {
  const columns = { t: [], ax: [], ay: [], vx: [], vy: [] };
  if (Array.isArray(shots)) {
    for (const s of shots) {
      if (!s || typeof s !== "object") continue;
      for (const key of SHOT_COLUMNS) columns[key].push(s[key]);
    }
    return columns;
  }
  if (!shots || typeof shots !== "object") return columns;
  for (const key of SHOT_COLUMNS) columns[key] = asArray(shots[key]);
  return columns;
};

// First index whose time is strictly greater than t. No cursor is kept: the user
// drags a scrubber, so every call must be able to land anywhere, backwards
// included.
const upperBound = (times, t) => {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] > t) hi = mid;
    else lo = mid + 1;
  }
  return lo;
};

export const createShotWindow = (shots, options) => {
  const opts = optionsOf(options);
  const lifetime = Math.max(numberOption(opts.lifetimeSeconds, 1.5), 0) || 1.5;
  const cap = Math.max(Math.floor(numberOption(opts.cap, 80)), 0);

  const columns = toColumns(shots);
  const src = columns.t;
  // Compact once at build time: a shot with an unusable time or endpoint is
  // dropped here rather than drawn as a line to the map origin.
  const T = [];
  const AX = [];
  const AY = [];
  const VX = [];
  const VY = [];
  for (let i = 0; i < src.length; i += 1) {
    const t = src[i];
    const ax = columns.ax[i];
    const ay = columns.ay[i];
    const vx = columns.vx[i];
    const vy = columns.vy[i];
    if (!isNum(t) || !isNum(ax) || !isNum(ay) || !isNum(vx) || !isNum(vy)) continue;
    T.push(t);
    AX.push(ax);
    AY.push(ay);
    VX.push(vx);
    VY.push(vy);
  }

  const buffer = [];

  // `stretch` lengthens the lifetime for fast playback; see stretchFor in replayEvents.
  const activeAt = (t, out, stretch = 1) => {
    const dest = Array.isArray(out) ? out : buffer;
    const life = lifetime * stretch;
    // A shot lives over [shot.t, shot.t + life), i.e. shot.t in (t - life, t].
    let from = upperBound(T, t - life);
    const to = upperBound(T, t);
    if (to - from > cap) from = to - cap;

    let n = 0;
    for (let i = from; i < to; i += 1) {
      const age = (t - T[i]) / life;
      const entry = dest[n];
      if (entry) {
        entry.ax = AX[i];
        entry.ay = AY[i];
        entry.vx = VX[i];
        entry.vy = VY[i];
        entry.age = age;
      } else {
        dest.push({ ax: AX[i], ay: AY[i], vx: VX[i], vy: VY[i], age });
      }
      n += 1;
    }
    dest.length = n;
    return dest;
  };

  return { activeAt };
};

// ------------------------------------------------------------- throw window

const THROW_COLUMNS = ["t", "k", "ax", "ay", "vx", "vy"];

// Same both-shapes tolerance as the shot window, and for the same reason:
// decodeReplay hands the rest of the app rows, the wire carries columns.
const toThrowColumns = (throws) => {
  const columns = { t: [], k: [], ax: [], ay: [], vx: [], vy: [] };
  if (Array.isArray(throws)) {
    for (const row of throws) {
      if (!row || typeof row !== "object") continue;
      for (const key of THROW_COLUMNS) columns[key].push(row[key]);
    }
    return columns;
  }
  if (!throws || typeof throws !== "object") return columns;
  for (const key of THROW_COLUMNS) columns[key] = asArray(throws[key]);
  return columns;
};

// A throw is an instant, so the marker needs a lifetime to be noticed at all.
// Four seconds rather than the shot layer's 1.5: long enough to read, short enough
// that ~170 throws a match never pile up on screen.
//
// `kinds` is the payload's throwKinds table, because `k` is an index into it and
// `damaging` lives there. The marker at (x, y) is where the item was THROWN
// FROM; (vx, vy) is where its damage landed and is null for 58% of real throws,
// which have no second position anywhere in telemetry.
export const createThrowWindow = (throws, kinds, options) => {
  const opts = optionsOf(options);
  const lifetime = Math.max(numberOption(opts.lifetimeSeconds, 4), 0) || 4;
  const cap = Math.max(Math.floor(numberOption(opts.cap, 20)), 0);
  const table = asArray(kinds);

  const columns = toThrowColumns(throws);
  const src = columns.t;
  const T = [];
  const K = [];
  const AX = [];
  const AY = [];
  const VX = [];
  const VY = [];
  for (let i = 0; i < src.length; i += 1) {
    const t = src[i];
    const ax = columns.ax[i];
    const ay = columns.ay[i];
    // A throw with no usable origin is dropped here rather than drawn at the
    // map origin. The endpoint is allowed to be missing.
    if (!isNum(t) || !isNum(ax) || !isNum(ay)) continue;
    const vx = columns.vx[i];
    const vy = columns.vy[i];
    T.push(t);
    K.push(columns.k[i]);
    AX.push(ax);
    AY.push(ay);
    VX.push(isNum(vx) ? vx : null);
    VY.push(isNum(vy) ? vy : null);
  }

  const buffer = [];

  const activeAt = (t, out, stretch = 1) => {
    const dest = Array.isArray(out) ? out : buffer;
    if (!isNum(t)) {
      dest.length = 0;
      return dest;
    }
    const life = lifetime * stretch;
    let from = upperBound(T, t - life);
    const to = upperBound(T, t);
    if (to - from > cap) from = to - cap;

    let n = 0;
    for (let i = from; i < to; i += 1) {
      const kind = table[K[i]] || null;
      const entry = dest[n];
      const next = {
        x: AX[i],
        y: AY[i],
        vx: VX[i],
        vy: VY[i],
        kind: kind ? kind.name : null,
        damaging: kind ? !!kind.damaging : false,
        hit: VX[i] !== null && VY[i] !== null,
        age: (t - T[i]) / life,
      };
      if (entry) Object.assign(entry, next);
      else dest.push(next);
      n += 1;
    }
    dest.length = n;
    return dest;
  };

  return { activeAt };
};

// ------------------------------------------------------------------- flight

// Liang-Barsky, run on the INFINITE line through the two exit points rather than
// on the segment between them: those points are only where the first and last
// player jumped, so the corridor has to be extended to the map edges to read as
// a flight path.
export const flightSegment = (flight, mapMax) => {
  if (!flight || typeof flight !== "object" || Array.isArray(flight)) return null;
  if (!isNum(mapMax) || mapMax <= 0) return null;

  const { x1, y1, x2, y2 } = flight;
  if (!isNum(x1) || !isNum(y1) || !isNum(x2) || !isNum(y2)) return null;

  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return null;

  let sMin = -Infinity;
  let sMax = Infinity;
  const edges = [
    [-dx, x1],
    [dx, mapMax - x1],
    [-dy, y1],
    [dy, mapMax - y1],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      // Parallel to this pair of edges: either wholly inside them or wholly out.
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > sMax) return null;
      if (r > sMin) sMin = r;
    } else {
      if (r < sMin) return null;
      if (r < sMax) sMax = r;
    }
  }
  if (!Number.isFinite(sMin) || !Number.isFinite(sMax) || sMin > sMax) return null;

  return {
    x1: x1 + sMin * dx,
    y1: y1 + sMin * dy,
    x2: x1 + sMax * dx,
    y2: y1 + sMax * dy,
  };
};

// How far outside the map box the plane may still be drawn, as a fraction of
// the box: the map is rendered scaled to fit, so a fraction stays the same
// visual slack on a 1000 m Haven as on an 8160 m Erangel. 2% is ~163 m on
// Erangel -- enough that the icon slides off rather than vanishing mid-air at
// the edge, and far too little to leave it parked in the margin.
const PLANE_MARGIN = 0.02;

// Where the cargo plane is at time t, or null when it should not be drawn.
//
// The flight is an exact straight line at constant speed (measured over 8 real
// matches: 0.00 m maximum deviation from the first-to-last chord), so the two
// jump points fully determine the plane's position at any time, extrapolated
// in BOTH directions -- it enters the map before the first player jumps and
// leaves after the last one does.
//
// The velocity comes from the two (position, time) pairs, not from the payload's
// `speed` field, because those pairs are the same numbers the corridor and the
// jump markers are drawn from: derived this way the icon is guaranteed to sit on
// its own dashed line and to reach each jump marker at that jump's own time.
// The two do agree to the precision either is shipped at -- a real payload's
// pairs imply 142.99 m/s against a `speed` of 142 -- but neither is exact:
// `speed` is Math.round(velocity / 100) at the first exit and the times are
// rounded to whole seconds, so only the pairs are self-consistent with the
// positions being drawn.
//
// This returns a fresh object rather than filling a caller-owned one, unlike the
// `out`-taking functions above: there is exactly one plane per frame, and null
// is the "not drawn" answer, which a reused object cannot express without a flag
// the caller would have to remember to check.
export const planeAt = (flight, t, mapMax) => {
  if (!flight || typeof flight !== "object" || Array.isArray(flight)) return null;
  if (!isNum(mapMax) || mapMax <= 0) return null;
  if (!isNum(t)) return null;

  const { x1, y1, t1, x2, y2, t2 } = flight;
  if (!isNum(x1) || !isNum(y1) || !isNum(x2) || !isNum(y2)) return null;
  if (!isNum(t1) || !isNum(t2)) return null;

  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return null;
  const dt = t2 - t1;
  if (dt === 0) return null;

  const vx = dx / dt;
  const vy = dy / dt;
  const x = x1 + vx * (t - t1);
  const y = y1 + vy * (t - t1);

  const margin = mapMax * PLANE_MARGIN;
  if (x < -margin || x > mapMax + margin) return null;
  if (y < -margin || y > mapMax + margin) return null;

  // Heading off the velocity, so it points along the direction of travel even
  // for a payload whose two samples arrive in reverse time order.
  return { x, y, angle: Math.atan2(vy, vx) };
};

const fade = (t, fadeStart, fadeEnd) => {
  if (!isNum(t)) return 1;
  if (!(fadeEnd > fadeStart)) return t >= fadeEnd ? 0 : 1;
  if (t <= fadeStart) return 1;
  if (t >= fadeEnd) return 0;
  return 1 - (t - fadeStart) / (fadeEnd - fadeStart);
};

export const flightAlpha = (t, options) => {
  const opts = optionsOf(options);
  return fade(t, numberOption(opts.fadeStart, 90), numberOption(opts.fadeEnd, 120));
};

// Landings are an early-match read, so they linger longer than the flight line.
export const landingsAlpha = (t, options) => {
  const opts = optionsOf(options);
  return fade(t, numberOption(opts.fadeStart, 120), numberOption(opts.fadeEnd, 180));
};

// -------------------------------------------------------------- special zones

// Index of the last path point at or before t. Same reason as the shot window:
// no cursor, because the scrubber goes both ways.
const floorIndex = (path, t) => {
  let lo = 0;
  let hi = path.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (path[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
};

const writeZone = (dest, n, type, x, y, r) => {
  const entry = dest[n];
  if (entry) {
    entry.type = type;
    entry.x = x;
    entry.y = y;
    entry.r = r;
  } else {
    dest.push({ type, x, y, r });
  }
};

export const specialZonesAt = (specialZones, t, out) => {
  const dest = Array.isArray(out) ? out : [];
  let n = 0;
  if (!isNum(t)) {
    dest.length = 0;
    return dest;
  }

  for (const zone of asArray(specialZones)) {
    if (!zone || typeof zone !== "object") continue;
    if (!isNum(zone.t0) || !isNum(zone.t1)) continue;
    if (t < zone.t0 || t > zone.t1) continue;

    const path = asArray(zone.path);
    if (path.length === 0) continue;

    const first = path[0];
    const last = path[path.length - 1];
    if (!first || !last || !isNum(first.x) || !isNum(first.y)) continue;

    let x;
    let y;
    // Clamped at both ends -- a sandstorm that walked off the map because a
    // reading was extrapolated past its last sample would be worse than one
    // that parks on its final position.
    if (path.length === 1 || !isNum(first.t) || t <= first.t) {
      x = first.x;
      y = first.y;
    } else if (!isNum(last.t) || !isNum(last.x) || !isNum(last.y) || t >= last.t) {
      x = isNum(last.x) ? last.x : first.x;
      y = isNum(last.y) ? last.y : first.y;
    } else {
      const i = floorIndex(path, t);
      const a = path[i] || first;
      const b = path[i + 1] || last;
      if (!isNum(a.x) || !isNum(a.y) || !isNum(b.x) || !isNum(b.y) || !isNum(a.t) || !isNum(b.t)) continue;
      const span = b.t - a.t;
      const f = span > 0 ? (t - a.t) / span : 0;
      x = a.x + (b.x - a.x) * f;
      y = a.y + (b.y - a.y) * f;
    }

    writeZone(dest, n, typeof zone.type === "string" ? zone.type : null, x, y, isNum(zone.r) ? zone.r : 0);
    n += 1;
  }

  dest.length = n;
  return dest;
};

// ------------------------------------------------------------------- health

// A threshold, not a gradient: the ring reads as one of three states, and a
// missing reading means "unhurt" rather than painting everyone as dying.
export const healthArc = (h) => {
  const value = isNum(h) ? h : 100;
  const fraction = Math.min(1, Math.max(0, value / 100));
  let level = "ok";
  if (value < 20) level = "danger";
  else if (value <= 50) level = "warn";
  return { fraction, level };
};

// ----------------------------------------------------------------- packages

export const packagesAt = (packages, t, out) => {
  const dest = Array.isArray(out) ? out : [];
  let n = 0;
  if (!isNum(t)) {
    dest.length = 0;
    return dest;
  }

  for (const pkg of asArray(packages)) {
    if (!pkg || typeof pkg !== "object") continue;
    const landT = pkg.t;
    if (!isNum(landT) || !isNum(pkg.x) || !isNum(pkg.y)) continue;
    // An unpaired land has no spawn, so the crate simply appears where it lands
    // and is never shown falling.
    const spawnT = isNum(pkg.ts) ? pkg.ts : landT;
    if (t < spawnT) continue;

    const falling = t < landT;
    // Spawn and land share x and y exactly -- a crate drops straight down, so
    // there is no movement to show on a map seen from above. How far through
    // the descent it is, is what the renderer has to work with instead.
    const span = landT - spawnT;
    const fall = span > 0 ? Math.min(1, Math.max(0, (t - spawnT) / span)) : 1;
    // Open from the moment somebody first takes from it, and it does not close.
    const looted = isNum(pkg.lootedAt) && t >= pkg.lootedAt;
    const entry = dest[n];
    const kind = typeof pkg.kind === "string" ? pkg.kind : null;
    if (entry) {
      entry.kind = kind;
      entry.x = pkg.x;
      entry.y = pkg.y;
      entry.falling = falling;
      entry.fall = fall;
      entry.looted = looted;
    } else {
      dest.push({ kind, x: pkg.x, y: pkg.y, falling, fall, looted });
    }
    n += 1;
  }

  dest.length = n;
  return dest;
};
