import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import ReplayStage from "./ReplayStage";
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
  ctx.drawImage = (image, x, y, side) => { draws.map = { x, y, side }; };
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
