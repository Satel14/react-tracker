import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import PlayerPage from "./PlayerPage";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

const never = () => new Promise(() => {});

vi.mock("../api/player", () => ({
  getPlayerData: async () => ({
    data: { data: { platformInfo: { platformSlug: "steam", platformUserHandle: "Neo" }, segments: [{ stats: {} }] } },
  }),
  getPlayerReports: () => never(),
  getPlayerExtras: () => never(),
  prefetchMatchReplay: () => never(),
  locatePlayer: () => never(),
  checkPcLauncher: () => never(),
}));
vi.mock("../api/census", () => ({ getRankDistribution: () => never(), default: () => never() }));
vi.mock("./MapsTab", () => ({ default: () => null }));
vi.mock("../component/Notification", () => ({ default: () => {} }));

const writeText = vi.fn();

beforeEach(() => {
  writeText.mockReset();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
  window.ResizeObserver = window.ResizeObserver || class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  delete navigator.clipboard;
  setTranslations({});
  setDefaultLanguage("en");
});

// OBS knows nothing of the language chosen here, so the address has to say it.
test.each([
  ["en", en, "/overlay/steam/Neo%231"],
  ["ua", ua, "/overlay/steam/Neo%231?lang=ua"],
])("the copied overlay address carries the language: %s", async (language, words, address) => {
  setLanguage(language);
  render(
    <MemoryRouter initialEntries={["/player/steam/Neo%231"]}>
      <Routes>
        <Route path="/player/:platform/:gameId" element={<PlayerPage />} />
      </Routes>
    </MemoryRouter>,
  );
  const button = await screen.findByRole("button", { name: new RegExp(words.pages.overlay.copyButton) });
  await act(async () => { fireEvent.click(button); });
  expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${address}`);
});
