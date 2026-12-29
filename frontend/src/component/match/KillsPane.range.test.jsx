import React from "react";
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import KillsPane from "./KillsPane";

vi.mock("./KillMap", () => ({ default: () => null }));

test("both ends of the time range have a name and read as a time", () => {
  render(<KillsPane kills={[]} rawMapName="Baltic_Main" duration={905} platform="steam" t={(key) => key} />);
  const ends = screen.getAllByRole("slider").map((el) => [el.getAttribute("aria-label"), el.getAttribute("aria-valuetext")]);
  expect(ends).toEqual([["pages.match.timeRangeStart", "00:00"], ["pages.match.timeRangeEnd", "15:05"]]);
});
