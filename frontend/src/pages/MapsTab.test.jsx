import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import MapsTab from "./MapsTab";

const heatmapCode = vi.hoisted(() => ({ loaded: false }));
vi.mock("../component/charts/AggregateHeatmap", () => {
  heatmapCode.loaded = true;
  return { default: ({ rawMapName }) => <div data-testid="aggregate">{rawMapName}</div> };
});

const t = (k) => k;
const matches = [{ id: "m1", mapName: "Erangel", rawMapName: "Baltic_Main", gameModeLabel: "SQUAD" }];
const miramar = { id: "m2", mapName: "Miramar", rawMapName: "Desert_Main" };

// First in this file: once loaded, the code stays loaded for the tests below.
test("loads the heatmap's code when there is a map to draw, not with the profile", async () => {
  const { container, rerender } = render(<MapsTab matches={[]} shard="steam" accountId="account.1" playerName="Me" />);
  expect(heatmapCode.loaded).toBe(false);

  rerender(<MapsTab matches={matches} shard="steam" accountId="account.1" playerName="Me" />);
  expect(container.querySelector(".map-stage .skeleton")).toBeInTheDocument();
  expect(await screen.findByTestId("aggregate")).toBeInTheDocument();
  expect(container.querySelector(".skeleton")).toBeNull();
});

test("shows the explanatory caption", () => {
  render(<MapsTab matches={matches} shard="steam" accountId="account.1" playerName="Me" t={t} />);
  expect(screen.getByText("pages.maps.description")).toBeInTheDocument();
});

test("renders the aggregate heatmap", async () => {
  render(<MapsTab matches={matches} shard="steam" accountId="account.1" playerName="Me" t={t} />);
  expect(await screen.findByTestId("aggregate")).toBeInTheDocument();
});

test("offers no map and asks for nothing when there are no recent matches", () => {
  render(<MapsTab matches={[]} shard="steam" accountId="account.1" playerName="Me" />);
  expect(screen.getByText("pages.maps.noMatches")).toBeInTheDocument();
  expect(screen.queryByTestId("aggregate")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByText("Baltic_Main")).toBeNull();
});

test("leaves out a map it has no picture for", async () => {
  const arena = { id: "m9", mapName: "Italy_TDM", rawMapName: "Italy_TDM_Main" };
  render(<MapsTab matches={[arena, ...matches]} shard="steam" accountId="account.1" playerName="Me" />);
  expect(await screen.findByTestId("aggregate")).toHaveTextContent("Baltic_Main");
  expect(screen.queryByText("Italy_TDM")).toBeNull();
});

test("picks a map when the matches arrive after the tab was opened", async () => {
  const { rerender } = render(<MapsTab matches={[]} shard="steam" accountId="account.1" playerName="Me" />);
  rerender(<MapsTab matches={[miramar]} shard="steam" accountId="account.1" playerName="Me" />);
  expect(await screen.findByTestId("aggregate")).toHaveTextContent("Desert_Main");
  expect(screen.getByText("Miramar")).toBeInTheDocument();
});

test("draws the map picked from the list, for as long as there are matches on it", async () => {
  const { rerender } = render(<MapsTab matches={[...matches, miramar]} shard="steam" accountId="account.1" playerName="Me" />);
  expect(await screen.findByTestId("aggregate")).toHaveTextContent("Baltic_Main");
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "pages.maps.selectMap" }));
  fireEvent.click(screen.getByText("Miramar"));
  expect(screen.getByTestId("aggregate")).toHaveTextContent("Desert_Main");

  rerender(<MapsTab matches={matches} shard="steam" accountId="account.1" playerName="Me" />);
  expect(screen.getByTestId("aggregate")).toHaveTextContent("Baltic_Main");
});

test("keeps the heatmap when the profile is updated and starts a new one for another player", async () => {
  const { rerender } = render(<MapsTab matches={matches} shard="steam" accountId="account.1" playerName="Me" />);
  const mine = await screen.findByTestId("aggregate");
  rerender(<MapsTab matches={[...matches, miramar]} shard="steam" accountId="account.1" playerName="Me" />);
  expect(screen.getByTestId("aggregate")).toBe(mine);

  // A squad-mate, whose recent matches are the same ones.
  rerender(<MapsTab matches={matches} shard="steam" accountId="account.2" playerName="Mate" />);
  expect(screen.getByTestId("aggregate")).not.toBe(mine);
});
