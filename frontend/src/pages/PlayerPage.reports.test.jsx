import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import PlayerPage from "./PlayerPage";

const getPlayerData = vi.fn();
const getPlayerReports = vi.fn();
const getPlayerExtras = vi.fn();

vi.mock("../api/player", () => ({
  getPlayerData: (...args) => getPlayerData(...args),
  getPlayerReports: (...args) => getPlayerReports(...args),
  getPlayerExtras: (...args) => getPlayerExtras(...args),
}));

vi.mock("../cookie/store", () => ({
  FAVORITES_UPDATED_EVENT: "favorites:updated",
  addHistory: () => {},
  isFavorite: () => Promise.resolve(false),
  toggleFavorite: () => Promise.resolve({ favorited: false }),
  refreshFavorite: () => {},
}));

vi.mock("./MapsTab", () => ({ default: () => <div data-testid="maps-tab" /> }));
vi.mock("../component/Notification", () => ({ default: () => {} }));

setTranslations({ en, ua });
setDefaultLanguage("en");

const NO_CLIPS = { data: { summary: {}, encounters: [] } };
const clipOf = (victim) => ({
  data: {
    summary: { total: 1, kills: 1, deaths: 0 },
    encounters: [{ id: victim, type: "kill", killer: "PlayerA", victim, mode: "squad", map: "Erangel", distance: 12, links: {} }],
  },
});
const ONE_CLIP = clipOf("Streamer");
// What the server sends when pubg.report is down: HTTP 200 and no data.
const REFUSED = { status: 200, message: "PUBG Report API error: 503", code: "unavailable" };

beforeEach(() => {
  getPlayerData.mockReset();
  getPlayerReports.mockReset();
  getPlayerExtras.mockReset();
  getPlayerReports.mockResolvedValue(NO_CLIPS);
  getPlayerExtras.mockResolvedValue({ data: null });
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

const payload = (platformInfo) => ({
  data: {
    data: {
      platformInfo: {
        platformSlug: "steam",
        platformUserId: "account.PlayerA",
        platformUserHandle: "PlayerA",
        ...platformInfo,
      },
      segments: [{ stats: { kd: { displayValue: "1.00" } } }],
      seasons: [],
      matches: { items: [], summary: { total: 0 } },
      profile: { status: "deferred" },
    },
  },
});

const renderPage = async (platformInfo) => {
  getPlayerData.mockResolvedValue(payload(platformInfo));
  render(
    <MemoryRouter initialEntries={["/player/steam/PlayerA"]}>
      <Routes>
        <Route path="/player/:platform/:gameId" element={<PlayerPage />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByText("PlayerA");
};

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const openTab = (name) => fireEvent.click(screen.getByRole("tab", { name }));
const openReports = () => openTab("Twitch Reports");
const pressUpdate = () => fireEvent.click(screen.getByRole("button", { name: /Update/ }));
const pane = () => within(document.querySelector(".ant-tabs-tabpane-active"));

test("a profile asks pubg.report for nothing until the tab with the clips is opened, and then once", async () => {
  await renderPage();
  await settle();
  expect(getPlayerReports).not.toHaveBeenCalled();

  openReports();
  await settle();
  expect(getPlayerReports).toHaveBeenCalledTimes(1);

  openTab("Overview");
  openReports();
  await settle();
  expect(getPlayerReports).toHaveBeenCalledTimes(1);
});

test("the single reports call carries the resolved account id, not just the name from the URL", async () => {
  await renderPage();
  openReports();
  await settle();

  expect(getPlayerReports).toHaveBeenCalledWith("account.PlayerA", "PlayerA");
});

test("a payload without an account id still asks by name rather than skipping reports", async () => {
  await renderPage({ platformUserId: null });
  openReports();
  await settle();

  expect(getPlayerReports).toHaveBeenCalledTimes(1);
  expect(getPlayerReports).toHaveBeenCalledWith(null, "PlayerA");
});

test("profile extras arriving later do not trigger a second reports call", async () => {
  let arrive;
  getPlayerExtras.mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
  await renderPage();
  openReports();
  await settle();
  arrive({ data: { status: "ok", clan: { name: "Clan" }, weaponMastery: null, survivalMastery: null } });
  await settle();

  expect(getPlayerReports).toHaveBeenCalledTimes(1);
});

test("clips that could not be loaded are not called absent, and can be asked for again", async () => {
  for (const failure of [() => Promise.resolve(REFUSED), () => Promise.reject(new Error("Failed to fetch"))]) {
    document.body.innerHTML = "";
    getPlayerReports.mockReset();
    getPlayerReports.mockImplementationOnce(failure);
    getPlayerReports.mockResolvedValue(ONE_CLIP);
    await renderPage();
    openReports();

    expect(await pane().findByText(en.pages.player.reports.fetchError)).toBeInTheDocument();
    expect(pane().queryByText(en.pages.player.empty.reports)).not.toBeInTheDocument();
    // The server's own words are for a log.
    expect(pane().queryByText(/API error|Failed to fetch/)).not.toBeInTheDocument();
    await settle();
    expect(getPlayerReports).toHaveBeenCalledTimes(1);

    fireEvent.click(pane().getByRole("button", { name: en.pages.playerError.retry }));
    expect(await pane().findByText("Streamer")).toBeInTheDocument();
    expect(getPlayerReports).toHaveBeenCalledTimes(2);
  }
});

test("Update asks for the clips again, and only when they are looked at", async () => {
  await renderPage();
  openReports();
  await settle();
  getPlayerReports.mockResolvedValue(ONE_CLIP);
  pressUpdate();
  expect(await screen.findByText("Streamer")).toBeInTheDocument();
  expect(getPlayerReports).toHaveBeenCalledTimes(2);

  openTab("Overview");
  pressUpdate();
  await screen.findByText("PlayerA");
  await settle();
  expect(getPlayerReports).toHaveBeenCalledTimes(2);
  openReports();
  await settle();
  expect(getPlayerReports).toHaveBeenCalledTimes(3);
});

describe("the clips on screen", () => {
  const { fetchError, notUpdated } = en.pages.player.reports;

  beforeEach(async () => {
    getPlayerReports.mockResolvedValue(ONE_CLIP);
    await renderPage();
    openReports();
    await screen.findByText("Streamer");
  });

  test("stay when an Update cannot renew them, and the tab says so", async () => {
    for (const failure of [() => Promise.resolve(REFUSED), () => Promise.reject(new Error("Failed to fetch"))]) {
      getPlayerReports.mockImplementationOnce(failure);
      pressUpdate();
      expect(await screen.findByText(notUpdated)).toBeInTheDocument();
      expect(pane().getByText("Streamer")).toBeInTheDocument();
      expect(pane().queryByText(fetchError)).not.toBeInTheDocument();
    }

    pressUpdate();
    await screen.findByText("Streamer");
    await settle();
    expect(pane().queryByText(notUpdated)).not.toBeInTheDocument();
  });

  test("stay until the newer ones are here", async () => {
    let arrive;
    getPlayerReports.mockReturnValueOnce(new Promise((resolve) => { arrive = resolve; }));
    pressUpdate();
    await screen.findByText("PlayerA", { selector: ".player-identity__name" });
    await settle();
    expect(getPlayerReports).toHaveBeenCalledTimes(2);
    expect(pane().getByText("Streamer")).toBeInTheDocument();

    arrive(clipOf("Newcomer"));
    expect(await pane().findByText("Newcomer")).toBeInTheDocument();
    expect(pane().queryByText("Streamer")).not.toBeInTheDocument();
  });
});

test("an empty list whose repeat fails is not shown as an answer", async () => {
  await renderPage();
  openReports();
  await pane().findByText(en.pages.player.empty.reports);
  getPlayerReports.mockResolvedValue(REFUSED);
  pressUpdate();
  expect(await screen.findByText(en.pages.player.reports.fetchError)).toBeInTheDocument();
  expect(pane().queryByText(en.pages.player.empty.reports)).not.toBeInTheDocument();
  expect(pane().getByRole("button", { name: en.pages.playerError.retry })).toBeInTheDocument();
});

test("a language switch does not ask again", async () => {
  await renderPage();
  openReports();
  await settle();
  act(() => setLanguage("ua"));
  await settle();
  expect(pane().getByText(ua.pages.player.empty.reports)).toBeInTheDocument();
  expect(getPlayerReports).toHaveBeenCalledTimes(1);
  act(() => setLanguage("en"));
});
