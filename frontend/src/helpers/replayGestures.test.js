import { claimPinch, createGestures, wheelZoom } from "./replayGestures";
import { clampCamera, fitCamera, scaleOf, screenToWorld, MAX_ZOOM, MIN_ZOOM } from "./replayCamera";

const VIEW = { vw: 600, vh: 600 };
const MAP = 6000;
const viewAt = (zoom, cx = MAP / 2, cy = MAP / 2) =>
  ({ ...VIEW, cam: clampCamera({ ...fitCamera(MAP), zoom, cx, cy }, VIEW.vw, VIEW.vh) });
// Runs moves the way a stage does: whatever comes back is the camera for the next one.
const play = (gestures, view, moves) => {
  for (const [id, x, y] of moves) view.cam = gestures.move(id, { x, y }, view);
  return view.cam;
};

test("a drag moves the map with the pointer, and not before it is a drag", () => {
  const g = createGestures();
  const view = viewAt(4);
  const start = view.cam;
  g.down(1, { x: 300, y: 300 }, view);
  expect(play(g, view, [[1, 303, 300]])).toBe(start);
  play(g, view, [[1, 260, 320]]);
  const s = scaleOf(start, VIEW.vw, VIEW.vh);
  expect(view.cam.cx).toBeCloseTo(start.cx + 40 / s, 6);
  expect(view.cam.cy).toBeCloseTo(start.cy - 20 / s, 6);
  expect(g.dragged).toBe(true);
  expect(g.up(1, view)).toBe(false);
});

test("a press that never moves away is a tap", () => {
  const g = createGestures();
  const view = viewAt(1);
  g.down(1, { x: 10, y: 10 }, view);
  play(g, view, [[1, 12, 11]]);
  expect(g.up(1, view)).toBe(true);
  expect(g.up(1, view)).toBe(false);
});

test("a press after a drag is a tap again", () => {
  const g = createGestures();
  const view = viewAt(4);
  g.down(1, { x: 300, y: 300 }, view);
  play(g, view, [[1, 340, 300]]);
  expect(g.up(1, view)).toBe(false);
  const dragged = view.cam;
  g.down(1, { x: 300, y: 300 }, view);
  expect(play(g, view, [[1, 303, 300]])).toBe(dragged);
  expect(g.up(1, view)).toBe(true);
});

test("a press the browser takes over is not a tap", () => {
  const g = createGestures();
  const view = viewAt(1);
  g.down(1, { x: 10, y: 10 }, view);
  g.cancel(1, view);
  expect(g.up(1, view)).toBe(false);
  expect(g.has(1)).toBe(false);
});

test("a drag that cannot move the map hands back the same camera", () => {
  const g = createGestures();
  const view = viewAt(1);
  const start = view.cam;
  g.down(1, { x: 300, y: 300 }, view);
  expect(play(g, view, [[1, 200, 100]])).toBe(start);
  // The real stage on a real map, where the clamp is off by a rounding error.
  const real = { vw: 1168, vh: 657, cam: fitCamera(8160) };
  g.cancel(1, view);
  g.down(2, { x: 300, y: 300 }, real);
  expect(g.move(2, { x: 200, y: 100 }, real)).toBe(real.cam);
});

test("a move of a pointer that is not down belongs to nobody", () => {
  const g = createGestures();
  expect(g.has(7)).toBe(false);
  const view = viewAt(3);
  expect(g.move(7, { x: 1, y: 1 }, view)).toBe(view.cam);
});

test("a camera that moved under a still finger is dragged on from where it is", () => {
  const g = createGestures();
  const view = viewAt(8);
  g.down(1, { x: 300, y: 300 }, view);
  view.cam = { ...view.cam, cx: view.cam.cx + 500 };
  const followed = view.cam;
  play(g, view, [[1, 310, 300]]);
  expect(view.cam.cx).toBeCloseTo(followed.cx - 10 / scaleOf(followed, VIEW.vw, VIEW.vh), 6);
});

test("the wheel can zoom in the middle of a drag without the map jumping", () => {
  const g = createGestures();
  const view = viewAt(4);
  g.down(1, { x: 300, y: 300 }, view);
  play(g, view, [[1, 250, 300]]);
  view.cam = clampCamera({ ...view.cam, zoom: 8 }, VIEW.vw, VIEW.vh);
  const zoomed = view.cam;
  play(g, view, [[1, 249, 300]]);
  expect(view.cam).toBe(zoomed);
  play(g, view, [[1, 229, 300]]);
  expect(view.cam.zoom).toBe(8);
  expect(view.cam.cx).toBeCloseTo(zoomed.cx + 20 / scaleOf(zoomed, VIEW.vw, VIEW.vh), 6);
});

test("two fingers zoom by their spread and keep the ground between them in place", () => {
  const g = createGestures();
  const view = viewAt(1);
  g.down(1, { x: 200, y: 150 }, view);
  g.down(2, { x: 260, y: 150 }, view);
  const ground = screenToWorld(view.cam, VIEW.vw, VIEW.vh, 230, 150);
  for (let i = 1; i <= 12; i += 1) play(g, view, [[1, 200 - i * 5, 150], [2, 260 + i * 5, 150]]);
  expect(view.cam.zoom).toBeCloseTo(3, 6);
  const under = screenToWorld(view.cam, VIEW.vw, VIEW.vh, 230, 150);
  expect(under.x).toBeCloseTo(ground.x, 6);
  expect(under.y).toBeCloseTo(ground.y, 6);
  // Moving both together drags the map along.
  play(g, view, [[1, 160, 170], [2, 340, 170]]);
  const moved = screenToWorld(view.cam, VIEW.vw, VIEW.vh, 250, 170);
  expect(moved.x).toBeCloseTo(ground.x, 6);
  expect(moved.y).toBeCloseTo(ground.y, 6);
});

test("a pinch stops at the smallest and at the largest zoom, and needs a spread to go by", () => {
  const pinch = (zoom, from, to) => {
    const g = createGestures();
    const view = viewAt(zoom);
    g.down(1, { x: 200, y: 300 }, view);
    g.down(2, { x: 200 + from, y: 300 }, view);
    return play(g, view, [[2, 200 + to, 300]]).zoom;
  };
  expect(pinch(2, 100, 20)).toBe(MIN_ZOOM);
  expect(pinch(8, 100, 390)).toBe(MAX_ZOOM);
  expect(pinch(2, 0, 100)).toBe(2);
});

test("the finger left over from a pinch goes on dragging, and is no tap when it lifts", () => {
  const g = createGestures();
  const view = viewAt(4);
  g.down(1, { x: 200, y: 300 }, view);
  g.down(2, { x: 400, y: 300 }, view);
  play(g, view, [[2, 420, 300]]);
  expect(g.up(2, view)).toBe(false);
  const before = view.cam;
  play(g, view, [[1, 201, 300]]);
  expect(view.cam.zoom).toBe(before.zoom);
  expect(view.cam.cx).toBeCloseTo(before.cx - 1 / scaleOf(before, VIEW.vw, VIEW.vh), 6);
  play(g, view, [[1, 260, 300]]);
  expect(view.cam.cx).toBeCloseTo(before.cx - 60 / scaleOf(before, VIEW.vw, VIEW.vh), 6);
  expect(g.up(1, view)).toBe(false);
});

describe("while the camera follows a player", () => {
  const following = (zoom) => ({ ...viewAt(zoom), follow: true });
  const s = scaleOf(viewAt(4).cam, VIEW.vw, VIEW.vh);

  test("a slip neither moves the map nor counts as a tap, and a drag catches up with the finger", () => {
    const g = createGestures();
    const view = following(4);
    const start = view.cam;
    g.down(1, { x: 300, y: 300 }, view);
    expect(play(g, view, [[1, 306, 300], [1, 316, 300]])).toBe(start);
    expect(g.up(1, view)).toBe(false);

    g.down(1, { x: 300, y: 300 }, view);
    play(g, view, [[1, 312, 300], [1, 320, 300]]);
    expect(view.cam.cx).toBeCloseTo(start.cx - 20 / s, 6);
    play(g, view, [[1, 321, 300]]);
    expect(view.cam.cx).toBeCloseTo(start.cx - 21 / s, 6);
  });

  test("the last finger of a pinch may slip too, and drags on from where the player went meanwhile", () => {
    const g = createGestures();
    const view = following(2);
    g.down(1, { x: 200, y: 300 }, view);
    g.down(2, { x: 300, y: 300 }, view);
    play(g, view, [[2, 400, 300]]);
    g.up(2, view);
    const pinched = view.cam;
    expect(pinched.zoom).toBeCloseTo(4, 6);
    expect(play(g, view, [[1, 201, 300], [1, 212, 300]])).toBe(pinched);
    view.cam = { ...pinched, cx: pinched.cx + 200 };
    play(g, view, [[1, 230, 300]]);
    expect(view.cam.cx).toBeCloseTo(pinched.cx + 200 - 30 / s, 6);
    expect(g.up(1, view)).toBe(false);
  });
});

test("a third finger does not break the pinch, nor does lifting it", () => {
  const g = createGestures();
  const view = viewAt(2);
  g.down(1, { x: 200, y: 300 }, view);
  g.down(2, { x: 300, y: 300 }, view);
  g.down(3, { x: 500, y: 500 }, view);
  g.up(3, view);
  play(g, view, [[2, 400, 300]]);
  expect(view.cam.zoom).toBeCloseTo(4, 6);
});

const wheel = (over) => ({ deltaY: 0, deltaMode: 0, ctrlKey: false, cancelable: true, ...over });

test("the wheel zooms in and out, and leaves the page alone once the map is as small as it gets", () => {
  expect(wheelZoom(wheel({ deltaY: -100 }), 1)).toBeGreaterThan(1);
  expect(wheelZoom(wheel({ deltaY: 100 }), 4)).toBeLessThan(4);
  expect(wheelZoom(wheel({ deltaY: 100 }), MIN_ZOOM)).toBeNull();
  // Ctrl and the wheel would zoom the whole page.
  expect(wheelZoom(wheel({ deltaY: 100, ctrlKey: true }), MIN_ZOOM)).not.toBeNull();
  // The page is already scrolling with this gesture.
  expect(wheelZoom(wheel({ deltaY: -100, cancelable: false }), 4)).toBeNull();
});

test("lines and pages of wheel travel count for more than pixels", () => {
  const by = (deltaMode) => wheelZoom(wheel({ deltaY: -2, deltaMode }), 2);
  expect(by(1)).toBeGreaterThan(by(0));
  expect(by(2)).toBeGreaterThan(by(1));
});

test("claimPinch takes two fingers from the browser and leaves it one", () => {
  const listeners = {};
  const el = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type, fn) => { if (listeners[type] === fn) delete listeners[type]; },
  };
  const release = claimPinch(el);
  const blocked = (type, over) => {
    let hit = false;
    listeners[type]({ cancelable: true, preventDefault: () => { hit = true; }, ...over });
    return hit;
  };
  expect(blocked("touchstart", { touches: [1] })).toBe(false);
  expect(blocked("touchstart", { touches: [1, 2] })).toBe(true);
  expect(blocked("gesturestart", {})).toBe(true);
  release();
  expect(listeners).toEqual({});
});
