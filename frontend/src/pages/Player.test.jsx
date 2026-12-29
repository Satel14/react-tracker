import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import Player from "./Player";

vi.mock("../api/player", () => ({ getPlayerSteamName: async () => ({ status: 200, data: "Example" }) }));
vi.mock("../component/Notification", () => ({ default: () => {} }));

beforeEach(() => {
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Player />
    </MemoryRouter>
  );

test("does not render the fabricated 'Player Online' widget", () => {
  renderPage();
  expect(screen.queryByText(/Player Online/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/1,133,462/)).not.toBeInTheDocument();
});

test("still renders the player search box", () => {
  renderPage();
  expect(screen.getByPlaceholderText("pages.search.steam")).toBeInTheDocument();
});

test("keeps whatever was typed inside a single player route segment", () => {
  const Location = () => <output data-testid="location">{useLocation().pathname}</output>;
  render(<MemoryRouter><Player /><Location /></MemoryRouter>);
  const query = "https://example.com/id/Example";
  fireEvent.change(screen.getByPlaceholderText("pages.search.steam"), { target: { value: query } });
  fireEvent.keyDown(screen.getByPlaceholderText("pages.search.steam"), { key: "Enter", code: "Enter", keyCode: 13 });
  expect(screen.getByTestId("location").textContent).toBe(`/player/steam/${encodeURIComponent(query)}`);
});
