import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import ReplayStage from "./ReplayStage";
import { useReplayClock } from "./useReplayClock";
import { createClockCore } from "../../helpers/replayClockCore";

// The stage with a size, a canvas that records, and frames that run when told to.
const MAP = 8160;
const track = (x, y, extra = {}) => ({ positions: [{ t: 0, x, y }, { t: 1000, x, y }], dropTime: null, deathTime: null, ...extra });
const players = [
  { name: "Me", accountId: "a.me", teamId: 1, isFocal: true, ...track(2000, 2000) },
  { name: "Foe", accountId: "a.foe", teamId: 2, isFocal: false, ...track(6000, 6000) },
  { name: "Gone", accountId: "a.gone", teamId: 3, isFocal: false, ...track(3000, 6000, { deathTime: 50 }) },
  { name: "Also", accountId: "a.also", teamId: 3, isFocal: false, ...track(5000, 3000, { deathTime: 50 }) },
];
const data = {
  rawMapName: "Baltic_Main", mapName: "Erangel", mapMax: MAP, focalTeamId: 1,
  players, kills: [], zones: [], shots: [], damage: [], throws: [], throwKinds: [],
};

let frames;
let images;
let draws;

const context = () => {
  const noop = () => {};
  const ctx = { globalAlpha: 1 };
  for (const name of ["setTransform", "save", "restore", "clearRect", "fillRect", "beginPath", "closePath", "rect", "arc",
    "fill", "stroke", "moveTo", "lineTo", "fillText", "setLineDash", "translate", "rotate", "scale"]) ctx[name] = noop;
  ctx.drawImage = (image, x, y, side) => { draws.map = { image, x, y, side }; };
  ctx.fx = () => { draws.scene += 1; };
  return ctx;
};

beforeEach(() => {
  frames = new Map();
  images = [];
  draws = { map: null, scene: 0 };
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (cb) => { id += 1; frames.set(id, cb); return id; });
  vi.stubGlobal("cancelAnimationFrame", (handle) => frames.delete(handle));
  vi.stubGlobal("Image", class { constructor() { this.width = 819; this.height = 819; images.push(this); } });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 800, height: 400, left: 0, top: 0, right: 800, bottom: 400 });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function get() {
    if (!this.ctx) {
      this.ctx = context();
      if (this.classList.contains("replay-stage__layer--fx")) this.ctx.clearRect = this.ctx.fx;
    }
    return this.ctx;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

let now = 0;
// Runs what is due, the way the browser would, and says how many frames there were.
const run = (max = 5, step = 16) => {
  let ran = 0;
  while (frames.size > 0 && ran < max) {
    const due = [...frames.values()];
    frames.clear();
    now += step;
    act(() => due.forEach((cb) => cb(now)));
    ran += 1;
  }
  return ran;
};

const mount = (props = {}) => {
  const clockRef = { current: createClockCore({ duration: 1000 }) };
  const onSelect = vi.fn();
  const publish = vi.fn();
  const stageRef = React.createRef();
  const ui = (over) => (
    <ReplayStage ref={stageRef} data={data} clockRef={clockRef} focusedAccountId={null} onSelect={onSelect}
      publish={publish} mapLabel="Erangel" {...props} {...over} />
  );
  const utils = render(ui({}));
  act(() => images.forEach((img) => img.onload?.()));
  run();
  const stage = utils.container.querySelector(".replay-stage");
  // The camera, read back from where the map was drawn.
  const cam = () => {
    const s = draws.map.side / MAP;
    return { zoom: draws.map.side / 400, cx: (400 - draws.map.x) / s, cy: (200 - draws.map.y) / s };
  };
  const at = (x, y) => { const c = cam(); const s = (400 * c.zoom) / MAP; return { clientX: (x - c.cx) * s + 400, clientY: (y - c.cy) * s + 200 }; };
  const press = (x, y, id = 1) => { fireEvent.pointerDown(stage, { pointerId: id, clientX: x, clientY: y }); };
  const drag = (dx, dy, id = 1) => {
    press(400, 200, id);
    fireEvent.pointerMove(stage, { pointerId: id, clientX: 400 + dx, clientY: 200 + dy });
    fireEvent.pointerUp(stage, { pointerId: id, clientX: 400 + dx, clientY: 200 + dy });
    run();
  };
  const tap = (point) => { fireEvent.pointerDown(stage, { pointerId: 1, ...point }); fireEvent.pointerUp(stage, { pointerId: 1, ...point }); };
  const wheel = (deltaY, n = 1, point = { clientX: 400, clientY: 200 }) => { for (let i = 0; i < n; i += 1) fireEvent.wheel(stage, { deltaY, ...point }); run(); };
  return { ...utils, ui, stage, stageRef, clockRef, onSelect, publish, cam, at, press, drag, tap, wheel };
};

describe("drawing only when there is something new", () => {
  it("stops asking for frames while the replay is paused", () => {
    const { clockRef } = mount();
    expect(frames.size).toBe(0);
    const before = draws.scene;
    act(() => clockRef.current.play());
    expect(run(20)).toBe(20);
    expect(draws.scene).toBe(before + 20);
    act(() => clockRef.current.pause());
    expect(run()).toBe(1);
    expect(frames.size).toBe(0);
  });

  it("wakes up for everything that changes the picture", () => {
    const { ui, rerender, stage, stageRef, clockRef, at, wheel } = mount();
    const redraws = (change) => { const before = draws.scene; act(change); run(); return draws.scene - before; };
    expect(redraws(() => {})).toBe(0);
    expect(redraws(() => clockRef.current.seek(5))).toBe(1);
    expect(redraws(() => clockRef.current.setSpeed(16))).toBe(1);
    expect(redraws(() => fireEvent.pointerMove(stage, { pointerId: 9, ...at(6000, 6000) }))).toBe(1);
    expect(redraws(() => fireEvent.pointerMove(stage, { pointerId: 9, ...at(6010, 6000) }))).toBe(0);
    expect(redraws(() => fireEvent.pointerLeave(stage))).toBe(1);
    expect(redraws(() => rerender(ui({ focusedAccountId: "a.foe" })))).toBe(1);
    expect(redraws(() => rerender(ui({ focusedAccountId: "a.foe", layers: { shots: true } })))).toBe(1);
    expect(redraws(() => wheel(-120))).toBe(1);
    expect(redraws(() => stageRef.current.resetView())).toBe(1);
    expect(redraws(() => images.at(-1).onload())).toBe(1);
    expect(redraws(() => images.find((img) => img.src.includes("CarePackage")).onload())).toBe(1);
    wheel(-120, 5);
    const sharper = images.at(-1);
    expect(sharper.src).toMatch(/2048/);
    expect(redraws(() => sharper.onload())).toBe(1);
    expect(draws.map.image).toBe(sharper);
  });

  it("draws the map again when its size changes while the replay is paused", () => {
    let resized;
    vi.stubGlobal("ResizeObserver", class { constructor(cb) { resized = cb; } observe() {} disconnect() {} });
    mount();
    const before = draws.scene;
    // Changing the size of a canvas also wipes it.
    draws.map = null;
    HTMLElement.prototype.getBoundingClientRect.mockReturnValue({ width: 600, height: 300, left: 0, top: 0, right: 600, bottom: 300 });
    act(() => resized());
    run();
    expect(draws.map?.side).toBe(300);
    expect(draws.scene).toBe(before + 1);
  });

  it("draws again when the theme changes while the replay is paused", async () => {
    const { container } = render(
      <div className="app red">
        <ReplayStage data={data} clockRef={{ current: createClockCore({ duration: 1000 }) }} focusedAccountId={null} onSelect={() => {}} mapLabel="Erangel" />
      </div>
    );
    run();
    const before = draws.scene;
    await act(async () => { container.firstChild.className = "app blue"; });
    run();
    expect(draws.scene).toBe(before + 1);
  });

  it("goes on until a kill line has faded, and then stops", () => {
    const { clockRef } = mount({ data: { ...data, kills: [{ t: 1, kx: 1, ky: 1, vx: 2, vy: 2 }] } });
    act(() => { clockRef.current.setSpeed(16); clockRef.current.play(); });
    run(10);
    act(() => clockRef.current.pause());
    expect(run(10)).toBe(10);
    expect(run(200)).toBeLessThan(200);
    expect(frames.size).toBe(0);
  });

  it("leaves the page showing the end of the match, however recently it was told the time", () => {
    const Player = () => {
      const clock = useReplayClock(10);
      return (
        <>
          <ReplayStage data={data} clockRef={clock.clockRef} publish={clock.publish} focusedAccountId={null} onSelect={() => {}} mapLabel="Erangel" />
          <button onClick={() => { clock.setSpeed(16); clock.toggle(); }}>{clock.playing ? "Pause" : "Play"}</button>
          <output>{Math.floor(clock.displayT)}</output>
        </>
      );
    };
    // Whatever the length of a frame, so that some run ends right after a tick was published.
    for (const step of [7, 16, 33, 45]) {
      const { getByRole, unmount } = render(<Player />);
      run(5, step);
      fireEvent.click(getByRole("button"));
      expect(run(500, step)).toBeLessThan(500);
      expect([getByRole("button").textContent, getByRole("status").textContent]).toEqual(["Play", "10"]);
      unmount();
    }
  });
});

it("keeps the short-lived marks up longer when the match runs fast", () => {
  const moments = {
    knocks: [{ t: 10, vx: 1000, vy: 1000, ax: null, ay: null }],
    damage: [{ t: 10, a: -1, v: 1, d: 19 }],
    shots: [{ t: 10, ax: 1000, ay: 1000, vx: 1500, vy: 1000 }],
    throws: [{ t: 10, k: 0, ax: 1000, ay: 1000, vx: null, vy: null }],
  };
  // Nobody on the map, so that every stroke and every text belongs to the one mark.
  const drawn = (kind, speed) => {
    const people = kind === "damage" ? players : [];
    const { container, clockRef, unmount } = mount({ data: { ...data, players: people, [kind]: moments[kind] }, layers: { shots: true } });
    const { ctx } = container.querySelector(".replay-stage__layer--fx");
    act(() => { clockRef.current.setSpeed(speed); clockRef.current.seek(19); });
    let marks = 0;
    ctx.stroke = () => { marks += 1; };
    ctx.fillText = (text) => { marks += text === "-19" ? 1 : 0; };
    run();
    unmount();
    return marks > 0;
  };
  for (const kind of Object.keys(moments)) expect([kind, drawn(kind, 1), drawn(kind, 16)]).toEqual([kind, false, true]);
});

describe("following a player", () => {
  const followed = { focusedAccountId: "a.me", follow: true };

  it("zooming keeps the followed player in the middle", () => {
    const onFollowChange = vi.fn();
    const { wheel, cam, stage } = mount({ ...followed, onFollowChange });
    wheel(-120, 6, { clientX: 700, clientY: 350 });
    expect(cam().zoom).toBeGreaterThan(4);
    expect(cam().cx).toBeCloseTo(2000, 0);
    expect(cam().cy).toBeCloseTo(2000, 0);
    fireEvent.doubleClick(stage, { clientX: 700, clientY: 350 });
    run();
    expect(cam().cx).toBeCloseTo(2000, 0);
    expect(onFollowChange).not.toHaveBeenCalled();
  });

  it("a drag lets go of him and says so once", () => {
    const onFollowChange = vi.fn();
    const { wheel, drag, cam } = mount({ ...followed, onFollowChange });
    wheel(-120, 6);
    drag(-200, 0);
    expect(cam().cx).toBeGreaterThan(2200);
    drag(-50, 0);
    expect(onFollowChange.mock.calls).toEqual([[false]]);
  });

  it("a drag that cannot move the map does not count", () => {
    const onFollowChange = vi.fn();
    const { drag } = mount({ ...followed, onFollowChange });
    drag(-200, 60);
    expect(onFollowChange).not.toHaveBeenCalled();
  });

  it("a pinch keeps him, although fingers never land or lift together", () => {
    const onFollowChange = vi.fn();
    const { stage, wheel, cam } = mount({ ...followed, onFollowChange });
    wheel(-120, 6);
    const start = cam().zoom;
    const finger = (type, id, x, y) => { fireEvent[type](stage, { pointerId: id, clientX: x, clientY: y }); run(); };
    const stays = (slip) => expect([slip, Math.round(cam().cx), Math.round(cam().cy)]).toEqual([slip, 2000, 2000]);
    // The first finger slips until the second one is down.
    finger("pointerDown", 1, 350, 200);
    for (const slip of [6, 12]) { finger("pointerMove", 1, 350, 200 + slip); stays(slip); }
    finger("pointerDown", 2, 450, 212);
    finger("pointerMove", 1, 325, 212);
    finger("pointerMove", 2, 475, 212);
    expect(cam().zoom).toBeCloseTo(start * 1.5, 6);
    // And the last one until it is up.
    finger("pointerUp", 2, 475, 212);
    for (const slip of [1, 6, 12]) { finger("pointerMove", 1, 325, 212 + slip); stays(slip); }
    expect(onFollowChange).not.toHaveBeenCalled();

    // Going on with that finger is a drag like any other.
    finger("pointerMove", 1, 325, 292);
    expect(onFollowChange.mock.calls).toEqual([[false]]);
    expect(cam().cy).toBeCloseTo(2000 - 80 / ((400 * start * 1.5) / MAP), 0);
  });

  it("has nobody to hold on to when nobody is chosen", () => {
    const onFollowChange = vi.fn();
    const { wheel, drag, cam } = mount({ focusedAccountId: null, follow: true, onFollowChange });
    wheel(-120, 6);
    const { cx } = cam();
    drag(-10, 0);
    expect(cam().cx).toBeGreaterThan(cx);
    expect(onFollowChange).not.toHaveBeenCalled();
  });

  it("leaves the camera alone while the player is still on the plane", () => {
    const aboard = [{ ...players[0], dropTime: 100 }];
    const { wheel, cam } = mount({ ...followed, data: { ...data, players: aboard } });
    wheel(-120, 6);
    expect([Math.round(cam().cx), Math.round(cam().cy)]).toEqual([MAP / 2, MAP / 2]);
  });

  it("shows where a player died, and then leaves the camera to the viewer", () => {
    const { clockRef, wheel, cam, ui, rerender } = mount({ focusedAccountId: "a.gone", follow: true });
    const seek = (t) => { act(() => clockRef.current.seek(t)); run(); };
    seek(100);
    // Zooming now goes to the cursor, and stays there while the replay moves on.
    wheel(-120, 6, { clientX: 700, clientY: 100 });
    seek(101);
    expect(cam().cx).toBeGreaterThan(5000);
    // Alive again earlier in the match, he is followed; his death brings the camera back once.
    seek(10);
    expect(cam().cx).toBeCloseTo(3000, 0);
    wheel(-60, 1, { clientX: 700, clientY: 100 });
    seek(60);
    expect(cam().cx).toBeCloseTo(3000, 0);
    wheel(-60, 1, { clientX: 700, clientY: 100 });
    expect(cam().cx).toBeGreaterThan(3010);
    // Choosing a body in the roster shows where it lies, also one that fell in the same second.
    rerender(ui({ focusedAccountId: "a.also" }));
    run();
    expect([Math.round(cam().cx), Math.round(cam().cy)]).toEqual([5000, 3000]);
    rerender(ui({ focusedAccountId: "a.gone" }));
    run();
    expect(cam().cx).toBeCloseTo(3000, 0);
  });
});

it("waits with the camera where a recalled player fell, and goes on with him once he is back", () => {
  const positions = [{ t: 0, x: 1400, y: 1000 }, { t: 10, x: 1500, y: 1000 }, { t: 60, x: 5000, y: 3000 }, { t: 100, x: 5000, y: 3400 }];
  const back = { name: "Back", accountId: "a.back", teamId: 4, isFocal: false, positions, out: [[10, 60]], deathTime: null, dropTime: null };
  const { clockRef, wheel, cam } = mount({ data: { ...data, players: [back] }, focusedAccountId: "a.back", follow: true });
  wheel(-120, 6);
  const at = (t) => { act(() => clockRef.current.seek(t)); run(); return [Math.round(cam().cx), Math.round(cam().cy)]; };
  expect([5, 10, 35, 59].map(at)).toEqual([[1450, 1000], [1500, 1000], [1500, 1000], [1500, 1000]]);
  expect([60, 80].map(at)).toEqual([[5000, 3000], [5000, 3200]]);
});

describe("clicks on the map", () => {
  it("selects at once, and clears a selection only when no second click follows", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { stage, tap, at, onSelect, rerender, ui } = mount({ focusedAccountId: "a.me" });
    tap(at(6000, 6000));
    expect(onSelect.mock.calls).toEqual([["a.foe"]]);
    rerender(ui({ focusedAccountId: "a.foe" }));
    onSelect.mockClear();

    tap({ clientX: 400, clientY: 20 });
    expect(onSelect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(onSelect.mock.calls).toEqual([[null]]);
    onSelect.mockClear();

    // A double click zooms and keeps the player.
    tap({ clientX: 400, clientY: 20 });
    tap({ clientX: 400, clientY: 20 });
    fireEvent.doubleClick(stage, { clientX: 400, clientY: 20 });
    vi.advanceTimersByTime(1000);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("a second click on the same player clears him, a double click does not", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { stage, tap, at, onSelect } = mount({ focusedAccountId: "a.foe" });
    const foe = at(6000, 6000);
    tap(foe);
    fireEvent.doubleClick(stage, foe);
    vi.advanceTimersByTime(1000);
    expect(onSelect).not.toHaveBeenCalled();
    run();
    tap(at(6000, 6000));
    vi.advanceTimersByTime(300);
    expect(onSelect.mock.calls).toEqual([[null]]);
  });

  it("choosing somebody else in time wins over a pending clear", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { tap, onSelect, rerender, ui } = mount({ focusedAccountId: "a.me" });
    tap({ clientX: 400, clientY: 20 });
    rerender(ui({ focusedAccountId: "a.foe" }));
    vi.advanceTimersByTime(1000);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("only the main button counts", () => {
    const { stage, at, onSelect } = mount();
    for (const button of [1, 2]) {
      fireEvent.pointerDown(stage, { pointerId: 1, button, ...at(6000, 6000) });
      fireEvent.pointerUp(stage, { pointerId: 1, button, ...at(6000, 6000) });
    }
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("a press on a link in the feed is the link's own", () => {
    const capture = vi.fn();
    const { container, stage, onSelect, cam } = mount({ focusedAccountId: "a.me", children: <a href="#x"><b>Name</b></a> });
    stage.setPointerCapture = capture;
    fireEvent.pointerDown(container.querySelector("b"), { pointerId: 1, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(container.querySelector("b"), { pointerId: 1, clientX: 5, clientY: 5 });
    fireEvent.doubleClick(container.querySelector("b"), { clientX: 5, clientY: 5 });
    run();
    expect(capture).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(cam().zoom).toBe(1);
  });

  it("two quick drags are not a double click", () => {
    const { stage, wheel, drag, cam } = mount();
    wheel(-120, 4);
    const { zoom } = cam();
    drag(60, 0);
    drag(60, 0);
    fireEvent.doubleClick(stage, { clientX: 460, clientY: 200 });
    run();
    expect(cam().zoom).toBe(zoom);
  });

  it("a press the browser turned into a page scroll is not a click", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { stage, press, onSelect } = mount({ focusedAccountId: "a.me" });
    press(400, 20);
    fireEvent.pointerCancel(stage, { pointerId: 1 });
    vi.advanceTimersByTime(1000);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("sharing the page with the map", () => {
  it("lets the wheel scroll the page while the whole map is in view", () => {
    const { stage } = mount();
    const taken = (deltaY) => !fireEvent.wheel(stage, { deltaY, clientX: 400, clientY: 200 });
    expect(taken(120)).toBe(false);
    expect(taken(-120)).toBe(true);
    expect(taken(120)).toBe(true);
    expect(taken(120)).toBe(false);
  });

  it("marks the stage as zoomed in, which is what stops a finger from scrolling the page", () => {
    const { stage, stageRef, wheel } = mount();
    expect(stage.hasAttribute("data-zoomed")).toBe(false);
    wheel(-120);
    expect(stage.hasAttribute("data-zoomed")).toBe(true);
    act(() => stageRef.current.resetView());
    expect(stage.hasAttribute("data-zoomed")).toBe(false);
  });

  it("takes two fingers from the browser, which would zoom the page with them", () => {
    const { stage } = mount();
    const taken = (fingers) => {
      const e = Object.assign(new Event("touchstart", { bubbles: true, cancelable: true }), { touches: Array(fingers).fill({}) });
      stage.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect([1, 2].map(taken)).toEqual([false, true]);
  });
});

it("paints the blue zone blue and the next circle white, as the game does", () => {
  const zones = [{ t: 0, bx: 4000, by: 4000, br: 3000, wx: 4200, wy: 4200, wr: 1000, phase: 1 }];
  const rings = () => {
    const seen = {};
    const { container, unmount } = mount({ data: { ...data, zones } });
    const { ctx } = container.querySelector(".replay-stage__layer--fx");
    let radius = 0;
    ctx.arc = (_x, _y, r) => { radius = Math.round((r * MAP) / 400); };
    ctx.stroke = () => { seen[radius] = ctx.strokeStyle; };
    fireEvent.pointerMove(container.querySelector(".replay-stage"), { pointerId: 9, clientX: 498, clientY: 298 });
    run();
    unmount();
    return [seen[3000], seen[1000]];
  };
  vi.spyOn(window, "getComputedStyle").mockReturnValue({ getPropertyValue: (name) => name });
  expect(rings()).toEqual(["--zone-blue", "--text-strong"]);
  // Without a stylesheet the stand-ins keep the same meaning.
  window.getComputedStyle.mockReturnValue({ getPropertyValue: () => "" });
  const [blue, white] = rings().map((colour) => colour.match(/\d+/g).map(Number));
  expect(blue[2]).toBeGreaterThan(blue[0] + 80);
  expect(Math.min(...white)).toBeGreaterThan(220);
});

it("redraws at the new density when the browser zoom changes and the size does not", () => {
  const listeners = [];
  vi.stubGlobal("devicePixelRatio", 1);
  vi.stubGlobal("matchMedia", (query) => ({
    media: query,
    addEventListener: (_type, cb) => listeners.push([query, cb]),
    removeEventListener: (_type, cb) => { const i = listeners.findIndex((l) => l[1] === cb); if (i >= 0) listeners.splice(i, 1); },
  }));
  const { container, unmount } = mount();
  const canvas = container.querySelector(".replay-stage__layer--fx");
  expect(canvas.width).toBe(800);
  vi.stubGlobal("devicePixelRatio", 1.5);
  act(() => listeners[0][1]());
  run();
  expect(canvas.width).toBe(1200);
  expect(listeners.map((l) => l[0])).toEqual(["(resolution: 1.5dppx)"]);
  unmount();
  expect(listeners).toEqual([]);
});

it("takes the element it is given to fullscreen, not only itself", () => {
  const request = vi.fn(() => Promise.resolve());
  Element.prototype.requestFullscreen = request;
  try {
    const player = document.createElement("section");
    const { container } = mount({ fullscreenRef: { current: player }, fullscreenLabel: "Full", exitFullscreenLabel: "Exit" });
    const button = container.querySelector(".replay-stage__fullscreen");
    fireEvent.click(button);
    expect(request.mock.contexts[0]).toBe(player);
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: player });
    act(() => { document.dispatchEvent(new Event("fullscreenchange")); });
    expect(button.getAttribute("aria-label")).toBe("Exit");
    document.exitFullscreen = vi.fn(() => Promise.resolve());
    fireEvent.click(button);
    expect(document.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    delete Element.prototype.requestFullscreen;
    delete document.exitFullscreen;
    delete document.fullscreenElement;
  }
});
