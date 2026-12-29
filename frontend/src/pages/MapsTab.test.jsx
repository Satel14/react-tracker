import React from "react";
import { render, screen } from "@testing-library/react";
import MapsTab from "./MapsTab";

vi.mock("../component/charts/AggregateHeatmap", () => ({
  default: ({ rawMapName }) => <div data-testid="aggregate">{rawMapName}</div>,
}));

const t = (k) => k;
const matches = [{ id: "m1", mapName: "Erangel", rawMapName: "Baltic_Main", gameModeLabel: "SQUAD" }];

test("shows the explanatory caption", () => {
  render(<MapsTab matches={matches} shard="steam" accountId="account.1" playerName="Me" t={t} />);
  expect(screen.getByText("pages.maps.description")).toBeInTheDocument();
});

test("renders the aggregate heatmap", () => {
  render(<MapsTab matches={matches} shard="steam" accountId="account.1" playerName="Me" t={t} />);
  expect(screen.getByTestId("aggregate")).toBeInTheDocument();
});

test("offers no map and asks for nothing when there are no recent matches", () => {
  render(<MapsTab matches={[]} shard="steam" accountId="account.1" playerName="Me" />);
  expect(screen.getByText("pages.maps.noMatches")).toBeInTheDocument();
  expect(screen.queryByTestId("aggregate")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByText("Baltic_Main")).toBeNull();
});

test("leaves out a map it has no picture for", () => {
  const arena = { id: "m9", mapName: "Italy_TDM", rawMapName: "Italy_TDM_Main" };
  render(<MapsTab matches={[arena, ...matches]} shard="steam" accountId="account.1" playerName="Me" />);
  expect(screen.getByTestId("aggregate")).toHaveTextContent("Baltic_Main");
  expect(screen.queryByText("Italy_TDM")).toBeNull();
});

test("picks a map when the matches arrive after the tab was opened", () => {
  const { rerender } = render(<MapsTab matches={[]} shard="steam" accountId="account.1" playerName="Me" />);
  const miramar = [{ id: "m2", mapName: "Miramar", rawMapName: "Desert_Main" }];
  rerender(<MapsTab matches={miramar} shard="steam" accountId="account.1" playerName="Me" />);
  expect(screen.getByTestId("aggregate")).toHaveTextContent("Desert_Main");
  expect(screen.getByText("Miramar")).toBeInTheDocument();
});
