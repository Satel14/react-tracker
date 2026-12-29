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
const followButton = () => screen.getByRole("button", { name: "pages.replay.follow" });
const row = (name) => document.querySelector(`.replay-roster__row[data-account="account.${name}"]`);
const press = (target, code, over = {}) => fireEvent.keyDown(target, { code, ...over });

beforeEach(() => {
  stage.props = null;
  localStorage.clear();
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

it("takes the controls to fullscreen together with the map, and opens the layers inside it", async () => {
  await open();
  const player = stage.props.fullscreenRef.current;
  expect(player).toContainElement(screen.getByTestId("stage"));
  expect(player).toContainElement(slider());
  expect(player).toContainElement(screen.getByText("pages.replay.play"));
  expect(player.querySelector(".replay-roster")).toBeNull();
  fireEvent.click(screen.getByText("pages.replay.layers"));
  expect(player).toContainElement(await screen.findByText("pages.replay.layerShots"));
});

it("tells the overlay how fast the match runs", async () => {
  await open();
  expect(stage.props.children.props.speed).toBe(4);
  press(window, "Digit4");
  expect(stage.props.children.props.speed).toBe(16);
});
