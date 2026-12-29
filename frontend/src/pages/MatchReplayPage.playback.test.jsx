import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MatchReplayPage from "./MatchReplayPage";

const player = (name, over = {}) => ({
  name, accountId: `account.${name.toLowerCase()}`, teamId: 1, isFocal: true,
  positions: [{ t: 0, x: 10, y: 10 }], deathTime: null, dropTime: null, ...over,
});

vi.mock("../api/player", () => ({
  getMatchReplay: vi.fn(() => Promise.resolve({
    data: {
      matchId: "m1", rawMapName: "Baltic_Main", mapName: "Erangel", mapMax: 8160, duration: 100,
      focalAccountId: "account.me", focalTeamId: 1, kills: [], zones: [],
      players: [player("Me"), player("Mate"), player("Foe", { teamId: 2, isFocal: false })],
    },
  })),
  getMatchAnalysis: vi.fn(() => new Promise(() => {})),
  getMatchScoreboard: vi.fn(() => new Promise(() => {})),
}));

// The stage has tests of its own; here only what the page hands to it matters.
const stage = { props: null, toggleFullscreen: vi.fn(), resetView: vi.fn() };
vi.mock("../component/charts/ReplayStage", async () => {
  const { forwardRef, useImperativeHandle } = await import("react");
  const Stub = forwardRef((props, ref) => {
    stage.props = props;
    useImperativeHandle(ref, () => ({ toggleFullscreen: stage.toggleFullscreen, resetView: stage.resetView }));
    return <div data-testid="stage">{props.children}</div>;
  });
  Stub.displayName = "ReplayStage";
  return { default: Stub };
});

// The real roster, with a note of what the page hands to it.
const roster = { props: null };
vi.mock("../component/charts/ReplayRoster", async (importOriginal) => {
  const { default: Roster } = await importOriginal();
  return { default: (props) => { roster.props = props; return <Roster {...props} />; } };
});

const open = async () => {
  render(
    <MemoryRouter initialEntries={["/match/steam/m1/replay?accountId=account.me"]}>
      <Routes>
        <Route path="/match/:platform/:matchId/replay" element={<MatchReplayPage />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByTestId("stage");
};

const slider = () => screen.getByRole("slider");
const at = () => Number(slider().getAttribute("aria-valuenow"));
const playing = () => screen.queryByText("pages.replay.pause") !== null;
const followButton = () => screen.getByRole("button", { name: "pages.replay.follow" });
const row = (name) => document.querySelector(`.replay-roster__row[data-account="account.${name}"]`);
const press = (target, code, over = {}) => fireEvent.keyDown(target, { code, ...over });

beforeEach(() => {
  stage.props = null;
  localStorage.clear();
});

describe("keys after a click", () => {
  // jsdom calls every focused element :focus-visible; a browser does not after a mouse click.
  const clickWithMouse = async (el, focusVisible = false) => {
    const matches = vi.spyOn(el, "matches").mockImplementation((selector) =>
      selector === ":focus-visible" ? focusVisible : Element.prototype.matches.call(el, selector));
    el.focus();
    fireEvent.click(el, { detail: 1 });
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    matches.mockRestore();
  };

  it("gives the keys back to the player after a mouse click on a control", async () => {
    await open();
    await clickWithMouse(row("mate"));
    expect(document.activeElement).toBe(document.body);
    press(document.activeElement, "Space");
    expect(playing()).toBe(true);
    expect(row("mate").className).toMatch(/is-selected/);
  });

  it("leaves the focus alone when it is the keyboard's", async () => {
    await open();
    await clickWithMouse(row("mate"), true);
    expect(document.activeElement).toBe(row("mate"));

    row("foe").focus();
    fireEvent.click(row("foe"), { detail: 0 });
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(document.activeElement).toBe(row("foe"));
    press(row("foe"), "Space");
    expect(playing()).toBe(false);
  });

  it("leaves tabs their own keys", async () => {
    await open();
    const tab = screen.getByRole("tab", { name: "pages.match.tabReplay" });
    press(tab, "Space");
    expect(playing()).toBe(false);
    press(tab, "ArrowRight");
    expect(at()).toBe(0);
  });

  it("takes a held Space for one press", async () => {
    await open();
    press(window, "Space");
    for (let i = 0; i < 5; i += 1) expect(press(window, "Space", { repeat: true })).toBe(false);
    expect(playing()).toBe(true);
  });
});

describe("moving through the match", () => {
  it("has a scrubber with a name, a readable value and the page's own steps", async () => {
    await open();
    expect(slider()).toHaveAttribute("aria-label", "pages.replay.scrubber");
    act(() => slider().focus());
    press(slider(), "ArrowRight", { keyCode: 39 });
    expect(at()).toBe(5);
    press(slider(), "End", { keyCode: 35 });
    expect(at()).toBe(100);
    expect(slider()).toHaveAttribute("aria-valuetext", "01:40");
    press(slider(), "Home", { keyCode: 36 });
    expect(at()).toBe(0);
    // Away from the scrubber these two belong to the page.
    expect(press(window, "End")).toBe(true);
    expect(at()).toBe(0);
    press(slider(), "Space");
    expect(playing()).toBe(true);
  });

  it("goes on playing after a step", async () => {
    await open();
    press(window, "Space");
    press(window, "ArrowRight");
    press(window, "Period");
    expect(at()).toBe(15);
    expect(playing()).toBe(true);
  });

  it("stops at the end instead of starting over when a step passes it", async () => {
    await open();
    for (let i = 0; i < 3; i += 1) press(window, "ArrowRight", { shiftKey: true });
    press(window, "Space");
    expect(playing()).toBe(true);
    press(window, "ArrowRight", { shiftKey: true });
    expect(at()).toBe(100);
    expect(playing()).toBe(false);
    // Play at the end still starts the match again.
    press(window, "Space");
    expect(at()).toBe(0);
    expect(playing()).toBe(true);
  });
});

describe("following", () => {
  it("shows when a drag switched it off, and choosing a player switches it on again", async () => {
    await open();
    expect(followButton()).toHaveAttribute("aria-pressed", "true");
    act(() => stage.props.onFollowChange(false));
    expect(followButton()).toHaveAttribute("aria-pressed", "false");
    expect(stage.props.follow).toBe(false);
    act(() => stage.props.onSelect(null));
    expect(followButton()).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(row("foe"));
    expect(stage.props.focusedAccountId).toBe("account.foe");
    expect(followButton()).toHaveAttribute("aria-pressed", "true");
  });

  it("stays off when the viewer switched it off himself", async () => {
    await open();
    act(() => stage.props.onFollowChange(false));
    fireEvent.click(followButton());
    fireEvent.click(followButton());
    fireEvent.click(row("mate"));
    expect(followButton()).toHaveAttribute("aria-pressed", "false");
  });
});

it("takes the controls to fullscreen together with the map, and opens their popups inside it", async () => {
  await open();
  const player = stage.props.fullscreenRef.current;
  expect(player).toContainElement(screen.getByTestId("stage"));
  expect(player).toContainElement(slider());
  expect(player).toContainElement(screen.getByText("pages.replay.play"));
  expect(player.querySelector(".replay-roster")).toBeNull();
  fireEvent.mouseEnter(slider());
  expect(player).toContainElement(await screen.findByRole("tooltip"));
  fireEvent.click(screen.getByText("pages.replay.layers"));
  expect(player).toContainElement(await screen.findByText("pages.replay.layerShots"));
  // The only placement antd shifts back onto a narrow screen.
  expect(player.querySelector(".match-replay__pop").className).toMatch(/ant-popover-placement-top(\s|$)/);
});

it("explains its own gestures and not the kill map's, where a double click fits the map", async () => {
  await open();
  expect(screen.getByText("pages.replay.stageHint")).toBeInTheDocument();
  expect(screen.queryByText("pages.replay.hint")).toBeNull();
});

it("hands the roster nothing new while only the clock moves", async () => {
  await open();
  const before = roster.props;
  act(() => { stage.props.clockRef.current.seek(0.4); stage.props.publish(); });
  expect(roster.props).not.toBe(before);
  expect(Object.keys(before).filter((key) => roster.props[key] !== before[key])).toEqual([]);
});

it("tells the overlay how fast the match runs", async () => {
  await open();
  expect(stage.props.children.props.speed).toBe(4);
  press(window, "Digit4");
  expect(stage.props.children.props.speed).toBe(16);
});
