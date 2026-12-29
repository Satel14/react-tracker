import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { vi } from "vitest";
import PlayerPage from "./PlayerPage";

// Drives the real page and the real API wrappers over a stubbed network, so a
// test sees what a visitor would: the requests, the toasts and the screen.

export const accountOf = (name) =>
  `account.${[...name].map((letter) => letter.charCodeAt(0).toString(16)).join("").padEnd(32, "0").slice(0, 32)}`;

export const stat = (value, displayValue = String(value)) => ({ value, displayValue });

export const S44 = "division.bro.official.pc-2018-44";
export const S43 = "division.bro.official.pc-2018-43";

export const seasonOf = (id = S44, overrides = {}) => ({
  id,
  isCurrentSeason: id === S44,
  includesRanked: true,
  rankedInfo: { tier: "gold", subTier: "3", label: "Gold 3", mode: "squad", currentRankPoint: 1972, bestRankPoint: 2088, avgRank: 10.7 },
  stats: { matchesPlayed: stat(70), wins: stat(5), kills: stat(120), kd: stat(2.1) },
  modes: {},
  breakdown: {
    normal: { matchesPlayed: stat(60), wins: stat(4), kills: stat(100) },
    ranked: { matchesPlayed: stat(10), wins: stat(1), kills: stat(20) },
  },
  ...overrides,
});

export const profileOf = (name = "PlayerA", overrides = {}) => ({
  platformInfo: { platformSlug: "steam", platformUserId: accountOf(name), platformUserHandle: name },
  segments: [{ stats: { kd: stat(2.62), wins: stat(203), matchesPlayed: stat(2723) } }],
  modes: {},
  seasons: [
    { id: S44, seasonNumber: 44, label: "Season #44", isCurrentSeason: true },
    { id: S43, seasonNumber: 43, label: "Season #43", isCurrentSeason: false },
  ],
  currentSeasonId: S44,
  selectedSeasonId: S44,
  season: seasonOf(),
  matches: { summary: { total: 0 }, items: [] },
  profile: { status: "deferred", error: null, banType: "Innocent", clan: null, survivalMastery: null, weaponMastery: null },
  ...overrides,
});

export const matchOf = (id, overrides = {}) => ({
  id,
  createdAt: "2026-12-21T20:09:08Z",
  mapName: "Erangel",
  rawMapName: "Baltic_Main",
  gameModeLabel: "Squad",
  matchType: "official",
  placement: 3,
  isWin: false,
  kills: 5,
  damage: 612,
  assists: 2,
  dbnos: 3,
  survivalTimeLabel: "28m 10s",
  longestKill: 143,
  teammates: [],
  ...overrides,
});

export const weaponOf = (name, overrides = {}) => ({
  raw: `Item_Weapon_${name}_C`,
  imageKey: `Item_Weapon_${name}_C`,
  category: "ar",
  name,
  level: 10,
  tier: 1,
  kills: 5,
  headshots: 1,
  damage: 100,
  groggies: 1,
  longestKill: 10,
  avgDamagePerKill: 20,
  xp: 100,
  ...overrides,
});

export const extrasOf = (overrides = {}) => ({
  status: "ok",
  error: null,
  banType: "Innocent",
  clan: { tag: "TAG", name: "Clan" },
  survivalMastery: { level: 123, tier: 5 },
  weaponMastery: [weaponOf("M416")],
  party: [],
  matchRegions: {},
  ...overrides,
});

export const reply = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

export const found = (profile) => reply({ status: 200, data: { data: profile } });

// `answers` maps an endpoint to a function of the request body. An endpoint
// nobody named answers with nothing, the way an optional one may.
export const stubApi = (answers = {}) => {
  const calls = [];
  const table = { rank: (body) => found(profileOf(body.gameId)), ...answers };
  globalThis.fetch = vi.fn(async (url, init) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "").replace(/^\/api/, "");
    const endpoint = path.split("?")[0].split("/").filter(Boolean).pop();
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ endpoint, path, body });
    const answer = table[endpoint];
    return answer ? answer(body) : reply({ status: 200, data: null });
  });
  return {
    calls,
    answers: table,
    to: (endpoint) => calls.filter((call) => call.endpoint === endpoint),
  };
};

export const gate = () => {
  const held = {};
  held.promise = new Promise((resolve, reject) => {
    held.open = resolve;
    held.fail = reject;
  });
  return held;
};

export const settle = (ms = 0) => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, ms));
});

export const browserStubs = () => {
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
};

const Bench = () => {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return (
    <>
      <p data-testid="address">{pathname + search}</p>
      {["PlayerA", "PlayerB"].map((name) => (
        <button key={name} type="button" onClick={() => navigate(`/player/steam/${name}`)}>{`go ${name}`}</button>
      ))}
      <button type="button" onClick={() => navigate(-1)}>go back</button>
      <button type="button" onClick={() => navigate("/help")}>leave</button>
    </>
  );
};

export const openProfile = async (path = "/player/steam/PlayerA", { wait = true } = {}) => {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/player/:platform/:gameId" element={<PlayerPage />} />
        <Route path="*" element={<p>another page</p>} />
      </Routes>
      <Bench />
    </MemoryRouter>
  );
  if (wait) await screen.findByText(path.split("?")[0].split("/").pop());
  return view;
};

export const goTo = (name) => fireEvent.click(screen.getByRole("button", { name: `go ${name}` }));
export const openTab = (name) => fireEvent.click(screen.getByRole("tab", { name }));
export const pane = () => document.querySelector(".ant-tabs-tabpane-active");
export const address = () => screen.getByTestId("address").textContent;

// What a player does between two looks: leaves the tab, plays, comes back.
export const comeBackAfter = (clock, ms) => {
  const visibility = (state) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  visibility("hidden");
  clock.mockReturnValue(Date.now() + ms);
  visibility("visible");
};
