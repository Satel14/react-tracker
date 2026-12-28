import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import Main from "./Main";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

vi.mock("../api/player", () => ({
  getPlayerSteamName: vi.fn(),
  getLiveSnapshot: async () => ({ data: null }),
  getRecentSearches: async () => ({ data: [] }),
}));

beforeEach(() => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage("en");
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
});

afterEach(() => {
  vi.useRealTimers();
  setTranslations({});
});

const Shell = () => {
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="location">{useLocation().pathname}</output>
      <Link to="/help">to help</Link>
      <button type="button" onClick={() => navigate(-1)}>back</button>
    </>
  );
};

const renderAt = (path, Page) =>
  render(
    <MemoryRouter initialEntries={["/before", path]} initialIndex={1}>
      <Shell />
      <Routes>
        <Route path={path} element={<Page />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>,
  );

const place = () => screen.getByTestId("location").textContent;
const box = () => screen.getByRole("searchbox");
const type = (value) => fireEvent.change(box(), { target: { value } });
const ENTER = { key: "Enter", code: "Enter", keyCode: 13 };
// With the key-up: antd ignores a key that is still held down.
const pressEnter = (node = box()) => {
  fireEvent.keyDown(node, ENTER);
  fireEvent.keyUp(node, ENTER);
};

describe.each([["the home page", "/", Main]])("a search from %s", (_name, path, Page) => {
  test("opens the profile at once", () => {
    renderAt(path, Page);
    type("Neo");
    pressEnter();
    expect(place()).toBe("/player/steam/Neo");
  });

  test("leaves one step to go back after an impatient second Enter", async () => {
    vi.useFakeTimers();
    renderAt(path, Page);
    type("Neo");
    const input = box();
    pressEnter(input);
    pressEnter(input);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    fireEvent.click(screen.getByText("back"));
    expect(place()).toBe(path);
  });

  test("does not pull the visitor away from the page they opened next", async () => {
    vi.useFakeTimers();
    renderAt(path, Page);
    type("Neo");
    pressEnter();
    fireEvent.click(screen.getByText("to help"));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(place()).toBe("/help");
  });
});
