import { MAX_ZOOM, MIN_ZOOM, baseScale, clampCamera, scaleOf, screenToWorld } from "./replayCamera";

// Drag, pinch and tap on a map, shared by the replay and the kill map. Points are
// CSS pixels inside the stage. A camera that did not change comes back as the same
// object, so a caller can tell whether there is anything to redraw.

// Past this many pixels a press is a drag and no longer a tap.
const SLOP = 4;
// Letting go of a followed player takes more: the fingers of a pinch never land or lift
// together, and the one alone on the glass slips meanwhile.
const FOLLOW_SLOP = 16;

// The clamp can be off by a rounding error, which is not a move.
const same = (a, b) => Math.abs(a - b) < 1e-6;
const settle = (next, cam) =>
  same(next.cx, cam.cx) && same(next.cy, cam.cy) && same(next.zoom, cam.zoom) ? cam : next;

export const createGestures = () => {
  const pointers = new Map();
  let from = null;
  let dragged = false;
  // Whether the press moves the map already.
  let moving = false;

  const spread = () => {
    const [a, b] = pointers.values();
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  const begin = ({ cam, vw, vh }) => {
    moving = false;
    if (pointers.size > 1) {
      const mid = spread();
      from = { pinch: true, dist: mid.dist, zoom: cam.zoom, ground: screenToWorld(cam, vw, vh, mid.x, mid.y) };
      dragged = true;
    } else {
      const [p] = pointers.values();
      from = { pinch: false, x: p.x, y: p.y, cx: cam.cx, cy: cam.cy, zoom: cam.zoom };
    }
  };

  const release = (id, view) => {
    if (!pointers.delete(id)) return;
    if (pointers.size > 0) begin(view);
    else from = null;
  };

  const pinch = ({ cam, vw, vh }) => {
    if (!(from.dist > 0)) return cam;
    const mid = spread();
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, from.zoom * (mid.dist / from.dist)));
    const s = baseScale(vw, vh, cam.mapMax) * zoom;
    if (s === 0) return cam;
    const cx = from.ground.x - (mid.x - vw / 2) / s;
    const cy = from.ground.y - (mid.y - vh / 2) / s;
    return settle(clampCamera({ ...cam, zoom, cx, cy }, vw, vh), cam);
  };

  const drag = (p, { cam, vw, vh, follow }) => {
    if (!moving) {
      const gone = Math.hypot(p.x - from.x, p.y - from.y);
      if (gone > SLOP) dragged = true;
      if (!dragged || (follow && gone <= FOLLOW_SLOP)) return cam;
      moving = true;
      // A camera that follows a player moved on while the finger was still.
      from.cx = cam.cx;
      from.cy = cam.cy;
    }
    if (cam.zoom !== from.zoom) begin({ cam, vw, vh });
    const s = scaleOf(cam, vw, vh);
    if (s === 0) return cam;
    const cx = from.cx - (p.x - from.x) / s;
    const cy = from.cy - (p.y - from.y) / s;
    return settle(clampCamera({ ...cam, cx, cy }, vw, vh), cam);
  };

  return {
    // Whether the last press turned into a drag or a pinch.
    get dragged() { return dragged; },
    get pinching() { return !!from?.pinch; },
    has: (id) => pointers.has(id),
    down(id, point, view) {
      pointers.set(id, point);
      dragged = false;
      begin(view);
    },
    move(id, point, view) {
      if (!pointers.has(id)) return view.cam;
      pointers.set(id, point);
      return from.pinch ? pinch(view) : drag(point, view);
    },
    // True when the press was a tap.
    up(id, view) {
      const tap = pointers.has(id) && pointers.size === 1 && !dragged;
      release(id, view);
      return tap;
    },
    cancel: release,
  };
};

export const pointIn = (el, e) => {
  const rect = el.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
};

// The zoom one wheel event asks for, or null when the event belongs to the page: the
// map cannot get any smaller, or the page is already scrolling with this gesture.
export const wheelZoom = (e, zoom) => {
  if (!e.cancelable || (e.deltaY >= 0 && zoom <= MIN_ZOOM && !e.ctrlKey)) return null;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const dy = Math.max(-120, Math.min(120, e.deltaY * unit));
  return zoom * Math.exp(-dy * (e.ctrlKey ? 0.02 : 0.0025));
};

// One finger may scroll the page where the map is at its smallest; two are always for the map.
export const claimPinch = (el) => {
  const block = (e) => { if (e.cancelable && (!e.touches || e.touches.length > 1)) e.preventDefault(); };
  el.addEventListener("touchstart", block, { passive: false });
  el.addEventListener("gesturestart", block, { passive: false });
  return () => {
    el.removeEventListener("touchstart", block);
    el.removeEventListener("gesturestart", block);
  };
};
