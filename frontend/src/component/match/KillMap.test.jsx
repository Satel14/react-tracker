import React from "react";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import KillMap from "./KillMap";

const t = (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key);
const kills = [
  { t: 30, kx: 1000, ky: 1000, vx: 1300, vy: 1400, isFocalKill: true },
  { t: 90, kx: 2000, ky: 2000, vx: 2100, vy: 2050, isFocalKill: false },
];

test("renders the map background image", () => {
  render(<KillMap kills={kills} rawMapName="Baltic_Main" mapMax={8160} t={t} />);
  expect(screen.getByRole("img", { name: /erangel/i })).toBeInTheDocument();
});

describe("a death nobody caused", () => {
  const alone = { id: 2, t: 120, kx: null, ky: null, vx: 4000, vy: 5000 };
  let drawn;
  let getContext;

  // jsdom has no canvas: this one keeps what the map drew, with the alpha it used.
  beforeEach(() => {
    getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function context() {
      if (!this.recorder) {
        const isFx = this.classList.contains("map-stage__fx");
        this.recorder = {
          globalAlpha: 1,
          setTransform() {}, fillRect() {}, drawImage() {}, beginPath() {}, moveTo() {}, stroke() {}, fill() {},
          clearRect() { if (isFx) drawn = { lines: 0, dots: [] }; },
          lineTo() { drawn.lines += 1; },
          arc() { drawn.dots.push(this.globalAlpha); },
        };
      }
      return this.recorder;
    };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 600, height: 600, top: 0, left: 0 });
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = getContext;
    vi.restoreAllMocks();
  });

  it("still gets its dot, without a line from nowhere", () => {
    render(<KillMap kills={[...kills, alone]} rawMapName="Baltic_Main" t={t} />);
    expect(drawn.dots).toHaveLength(3);
    expect(drawn.lines).toBe(2);
  });

  it("lights up when its row is pointed at", () => {
    const list = [...kills.map((k, id) => ({ ...k, id })), alone];
    render(<KillMap kills={list} rawMapName="Baltic_Main" highlightId={2} t={t} />);
    expect(drawn.dots).toEqual([0.25, 0.25, 1]);
  });
});

test("carries no time range of its own", () => {
  // KillsPane owns it, because the feed beside this map has to narrow with it.
  // A second slider here would be two controls for one window.
  const { container } = render(<KillMap kills={kills} rawMapName="Baltic_Main" mapMax={8160} t={t} />);
  expect(container.querySelector(".ant-slider")).toBeNull();
  expect(screen.queryByText("pages.match.timeRange")).toBeNull();
});
