import React from "react";
import { render, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import MapStage from "./MapStage";
import { MIN_ZOOM } from "../../helpers/replayCamera";

// jsdom hands back no 2D context, so nothing would paint and there would be
// nothing to observe. A recording stub gives the component a context to draw
// into and the test a record of what it drew with.
const fakeCtx = () => ({
  calls: [],
  setTransform() {},
  clearRect() {},
  fillRect() {},
  drawImage(...args) { this.calls.push({ name: "drawImage", args }); },
  beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, stroke() {}, fill() {},
  fillStyle: "", strokeStyle: "", lineWidth: 0, lineCap: "", lineJoin: "",
});

let contexts = [];
let originalGetContext;

beforeEach(() => {
  contexts = [];
  originalGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext() {
    if (!this.__ctx) {
      this.__ctx = fakeCtx();
      contexts.push(this.__ctx);
    }
    return this.__ctx;
  };
  // jsdom reports every element as 0x0, and the stage does nothing without a
  // size. 600x600 is what a card gives it.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width: 600, height: 600, top: 0, left: 0, right: 600, bottom: 600, x: 0, y: 0,
  });
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const mount = (props = {}) => {
  const cams = [];
  const paint = vi.fn((ctx, view) => cams.push({ ...view.cam }));
  const utils = render(<MapStage rawMapName="Baltic_Main" paint={paint} {...props} />);
  return { ...utils, paint, cams, stage: utils.container.querySelector(".map-stage") };
};

describe("MapStage", () => {
  it("names itself after the map it is showing", () => {
    const { getByRole } = mount();
    expect(getByRole("img")).toHaveAttribute("aria-label", "Erangel");
  });

  it("draws under and over: a raster canvas and one for the caller", () => {
    const { container } = mount();
    expect(container.querySelector("canvas.map-stage__bg")).toBeInTheDocument();
    expect(container.querySelector("canvas.map-stage__fx")).toBeInTheDocument();
  });

  it("hands the caller a camera fitted to the whole map", () => {
    const { paint, cams } = mount();
    expect(paint).toHaveBeenCalled();
    const cam = cams[cams.length - 1];
    expect(cam.zoom).toBe(MIN_ZOOM);
    // Centred, so the fit shows the map rather than a corner of it.
    expect(cam.cx).toBeCloseTo(cam.mapMax / 2, 6);
    expect(cam.cy).toBeCloseTo(cam.mapMax / 2, 6);
  });

  it("zooms on the wheel and repaints at the new scale", () => {
    // The whole reason this component exists: the marks are redrawn for the new
    // camera instead of a fixed-resolution canvas being magnified.
    const { stage, cams } = mount();
    const before = cams.length;
    fireEvent.wheel(stage, { deltaY: -200, clientX: 300, clientY: 300 });
    expect(cams.length).toBeGreaterThan(before);
    expect(cams[cams.length - 1].zoom).toBeGreaterThan(MIN_ZOOM);
  });

  it("pans on a drag, and only while the pointer is down", () => {
    const { stage, cams } = mount();
    // Zoomed in first: at the fit the camera is clamped and cannot pan at all.
    fireEvent.wheel(stage, { deltaY: -400, clientX: 300, clientY: 300 });
    const start = cams[cams.length - 1];

    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 200, clientY: 300 });
    const dragged = cams[cams.length - 1];
    expect(dragged.cx).not.toBeCloseTo(start.cx, 3);

    fireEvent.pointerUp(stage, { pointerId: 1 });
    const settled = cams.length;
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 100, clientY: 300 });
    expect(cams.length).toBe(settled);
  });

  it("ignores a move with no drag behind it", () => {
    // Every mouse move across the map with no button held comes through here.
    const { stage, cams } = mount();
    const before = cams.length;
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 120, clientY: 340 });
    expect(cams.length).toBe(before);
  });

  it("zooms on a pinch and stays under the fingers", () => {
    const { stage, cams } = mount();
    const finger = (type, id, x, y) => fireEvent[type](stage, { pointerId: id, clientX: x, clientY: y });
    finger("pointerDown", 1, 270, 200);
    finger("pointerDown", 2, 330, 200);
    for (let i = 1; i <= 12; i += 1) {
      finger("pointerMove", 1, 270 - i * 5, 200);
      finger("pointerMove", 2, 330 + i * 5, 200);
    }
    const pinched = cams.at(-1);
    expect(pinched.zoom).toBeCloseTo(3, 6);
    // 200 px down the fitted 600 px map is a third of the way, before and after.
    expect(pinched.cy + (200 - 300) * (pinched.mapMax / 600 / 3)).toBeCloseTo(pinched.mapMax / 3, 4);

    // The finger that stays down goes on dragging.
    finger("pointerUp", 2, 390, 200);
    finger("pointerMove", 1, 260, 200);
    expect(cams.at(-1).cx).toBeLessThan(pinched.cx);
    expect(cams.at(-1).zoom).toBeCloseTo(3, 6);
  });

  it("leaves the wheel and one finger to the page while the whole map is in view", () => {
    const { stage } = mount();
    const taken = (deltaY) => !fireEvent.wheel(stage, { deltaY, clientX: 300, clientY: 300 });
    expect(taken(120)).toBe(false);
    expect(stage.hasAttribute("data-zoomed")).toBe(false);
    expect(taken(-120)).toBe(true);
    expect(stage.hasAttribute("data-zoomed")).toBe(true);
    expect(taken(120)).toBe(true);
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

  it("gives one finger back to the page when another map opens at its fit", () => {
    const { stage, rerender } = mount();
    fireEvent.wheel(stage, { deltaY: -400, clientX: 300, clientY: 300 });
    expect(stage.hasAttribute("data-zoomed")).toBe(true);
    rerender(<MapStage rawMapName="Desert_Main" paint={() => {}} />);
    expect(stage.hasAttribute("data-zoomed")).toBe(false);
  });

  it("does not drag with any button but the main one", () => {
    const { stage, cams } = mount();
    fireEvent.wheel(stage, { deltaY: -400, clientX: 300, clientY: 300 });
    const before = cams.length;
    fireEvent.pointerDown(stage, { pointerId: 1, button: 2, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 200, clientY: 300 });
    expect(cams.length).toBe(before);
  });

  it("measures again when the browser zoom changes the density", () => {
    let changed;
    vi.stubGlobal("devicePixelRatio", 1);
    vi.stubGlobal("matchMedia", () => ({ addEventListener: (_type, cb) => { changed = cb; }, removeEventListener() {} }));
    const { container } = mount();
    const canvas = container.querySelector(".map-stage__fx");
    expect(canvas.width).toBe(600);
    vi.stubGlobal("devicePixelRatio", 2);
    changed();
    expect(canvas.width).toBe(1200);
  });

  it("steps in on a double-click, and back out to the fit on the next one", () => {
    const { stage, cams } = mount();
    fireEvent.doubleClick(stage, { clientX: 300, clientY: 300 });
    const stepped = cams[cams.length - 1].zoom;
    expect(stepped).toBeGreaterThan(MIN_ZOOM);

    fireEvent.doubleClick(stage, { clientX: 300, clientY: 300 });
    expect(cams[cams.length - 1].zoom).toBe(MIN_ZOOM);
  });

  it("does not take the end of a drag for a double-click", () => {
    const { stage, cams } = mount();
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 380, clientY: 300 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    const before = cams[cams.length - 1].zoom;
    fireEvent.doubleClick(stage, { clientX: 380, clientY: 300 });
    expect(cams[cams.length - 1].zoom).toBe(before);
  });

  it("repaints when the caller's paint changes", () => {
    // A new time range on the kill map is a new paint function, and the picture
    // has to follow it without any gesture.
    const first = vi.fn();
    const { rerender } = render(<MapStage rawMapName="Baltic_Main" paint={first} />);
    const second = vi.fn();
    rerender(<MapStage rawMapName="Baltic_Main" paint={second} />);
    expect(second).toHaveBeenCalled();
  });

  it("survives a caller that gives it no paint at all", () => {
    expect(() => render(<MapStage rawMapName="Baltic_Main" />)).not.toThrow();
  });

  it("survives a canvas with no 2D context", () => {
    HTMLCanvasElement.prototype.getContext = () => null;
    const paint = vi.fn();
    expect(() => render(<MapStage rawMapName="Baltic_Main" paint={paint} />)).not.toThrow();
    expect(paint).not.toHaveBeenCalled();
  });
});


test("preserves the camera when the kill-map paint callback changes", () => {
  const { stage, cams, rerender } = mount();
  fireEvent.wheel(stage, { deltaY: -120, clientX: 150, clientY: 200 });
  const zoomed = { ...cams.at(-1) };
  const paint = vi.fn();
  rerender(<MapStage rawMapName="Baltic_Main" paint={paint} />);
  expect(paint.mock.calls.at(-1)[1].cam).toEqual(zoomed);
  rerender(<MapStage rawMapName="Desert_Main" paint={paint} />);
  expect(paint.mock.calls.at(-1)[1].cam.zoom).toBe(MIN_ZOOM);
});

test.each(["base", "2048"])("keeps the sharp raster when %s finishes late", (lateTier) => {
  const images = [];
  vi.stubGlobal("Image", class {
    constructor() { this.complete = true; this.width = 4096; this.height = 4096; images.push(this); }
  });
  const { stage, container } = mount();
  for (let i = 0; i < 7; i += 1) fireEvent.wheel(stage, { deltaY: -120, clientX: 300, clientY: 300 });
  const sharp = images.find((img) => img.src.includes("4096"));
  const late = lateTier === "base" ? images[0] : images.find((img) => img.src.includes("2048"));
  expect(sharp).toBeDefined();
  expect(late).toBeDefined();
  sharp.onload();
  const ctx = container.querySelector(".map-stage__bg").getContext("2d");
  expect(ctx.calls.at(-1).args[0]).toBe(sharp);
  late.onload();
  fireEvent.wheel(stage, { deltaY: 10, clientX: 300, clientY: 300 });
  expect(ctx.calls.at(-1).args[0]).toBe(sharp);
});
