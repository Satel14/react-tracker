import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import PlayerPage from "./PlayerPage";

const getPlayerData = vi.fn();
const getPlayerReports = vi.fn();
const getPlayerExtras = vi.fn();
const addHistory = vi.fn();

vi.mock("../api/player", () => ({
  getPlayerData: (...args) => getPlayerData(...args),
  getPlayerReports: (...args) => getPlayerReports(...args),
  getPlayerExtras: (...args) => getPlayerExtras(...args),
}));

vi.mock("../cookie/store", () => ({
  FAVORITES_UPDATED_EVENT: "favorites:updated",
  addHistory: (...args) => addHistory(...args),
  isFavorite: () => Promise.resolve(false),
  toggleFavorite: () => Promise.resolve({ favorited: false }),
  refreshFavorite: () => {},
}));

vi.mock("./MapsTab", () => ({ default: () => <div data-testid="maps-tab" /> }));
vi.mock("../component/Notification", () => ({ default: () => {} }));

beforeEach(() => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  getPlayerData.mockReset();
  getPlayerReports.mockReset();
  getPlayerExtras.mockReset();
  addHistory.mockReset();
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

const rankPayload = (handle) => ({
  data: {
    data: {
      platformInfo: {
        platformSlug: "steam",
        platformUserId: `account.${handle}`,
        platformUserHandle: handle,
      },
      segments: [{ stats: { kd: { displayValue: "1.00" } } }],
      seasons: [],
      matches: { items: [], summary: {} },
      profile: {},
    },
  },
});

const reportsPayload = (killer) => ({
  data: {
    summary: { total: 1, kills: 1, deaths: 0 },
    encounters: [
      {
        id: `${killer}-1`,
        type: "kill",
        killer,
        victim: "SomeVictim",
        map: "Erangel",
        mode: "squad-fpp",
        distance: 42,
        timeDiff: "00:00:12",
        timeEvent: "2026-07-01T10:00:00.000Z",
      },
    ],
  },
});

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flush = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const Nav = () => {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" data-testid="go-b" onClick={() => navigate("/player/steam/PlayerB")}>
        go b
      </button>
      <button type="button" data-testid="go-xbox-b" onClick={() => navigate("/player/xbox/PlayerB")}>
        go xbox b
      </button>
    </>
  );
};

const renderAt = (path = "/player/steam/PlayerA") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/player/:platform/:gameId" element={<PlayerPage />} />
      </Routes>
      <Nav />
    </MemoryRouter>
  );

const openReportsTab = () => fireEvent.click(screen.getByRole("tab", { name: "Twitch Reports" }));

test("never requests reports with the previous player's identity after navigating", async () => {
  getPlayerData.mockImplementation((_platform, gameId) => Promise.resolve(rankPayload(gameId)));
  getPlayerReports.mockResolvedValue(reportsPayload("Nobody"));

  renderAt();
  await screen.findByText("PlayerA");
  openReportsTab();
  await waitFor(() => expect(getPlayerReports).toHaveBeenCalledTimes(1));
  const callsBeforeNavigation = getPlayerReports.mock.calls.length;

  fireEvent.click(screen.getByTestId("go-b"));
  await screen.findByText("PlayerB");
  openReportsTab();
  await waitFor(() => {
    expect(getPlayerReports).toHaveBeenCalledWith("account.PlayerB", "PlayerB");
  });

  const callsAfterNavigation = getPlayerReports.mock.calls.slice(callsBeforeNavigation);
  expect(callsAfterNavigation.length).toBeGreaterThan(0);
  expect(callsAfterNavigation.map(([accountId]) => accountId)).not.toContain("account.PlayerA");
  expect(callsAfterNavigation.map(([, playerName]) => playerName)).not.toContain("PlayerA");
  expect(callsAfterNavigation).toEqual([["account.PlayerB", "PlayerB"]]);
});

test("the clips of one player never stand on the next one's page", async () => {
  const next = deferred();
  getPlayerData.mockImplementation((_platform, gameId) => Promise.resolve(rankPayload(gameId)));
  getPlayerReports.mockImplementation((_accountId, playerName) =>
    playerName === "PlayerA" ? Promise.resolve(reportsPayload("AlphaKiller")) : next.promise
  );

  renderAt();
  await screen.findByText("PlayerA");
  openReportsTab();
  await screen.findByText("AlphaKiller");

  fireEvent.click(screen.getByTestId("go-b"));
  await screen.findByText("PlayerB");
  openReportsTab();
  await waitFor(() => expect(getPlayerReports).toHaveBeenLastCalledWith("account.PlayerB", "PlayerB"));
  expect(screen.queryByText("AlphaKiller")).not.toBeInTheDocument();

  next.reject(new Error("no clips today"));
  expect(await screen.findByText(en.pages.player.reports.fetchError)).toBeInTheDocument();
  expect(screen.queryByText("AlphaKiller")).not.toBeInTheDocument();
});

test("ignores a late reports response for the previous player", async () => {
  const stale = deferred();
  getPlayerData.mockImplementation((_platform, gameId) => Promise.resolve(rankPayload(gameId)));
  getPlayerReports.mockImplementation((accountId, playerName) =>
    `${accountId} ${playerName}`.includes("PlayerA")
      ? stale.promise
      : Promise.resolve(reportsPayload("BravoKiller"))
  );

  renderAt();
  await screen.findByText("PlayerA");
  openReportsTab();

  fireEvent.click(screen.getByTestId("go-b"));
  await screen.findByText("PlayerB");

  openReportsTab();
  expect(await screen.findByText("BravoKiller")).toBeInTheDocument();

  stale.resolve(reportsPayload("AlphaKiller"));
  await flush();

  expect(screen.getByText("BravoKiller")).toBeInTheDocument();
  expect(screen.queryByText("AlphaKiller")).not.toBeInTheDocument();
});

test("ignores a late reports rejection for the previous player", async () => {
  const stale = deferred();
  getPlayerData.mockImplementation((_platform, gameId) => Promise.resolve(rankPayload(gameId)));
  getPlayerReports.mockImplementation((accountId, playerName) =>
    `${accountId} ${playerName}`.includes("PlayerA")
      ? stale.promise
      : Promise.resolve(reportsPayload("BravoKiller"))
  );

  renderAt();
  await screen.findByText("PlayerA");
  openReportsTab();

  fireEvent.click(screen.getByTestId("go-b"));
  await screen.findByText("PlayerB");

  openReportsTab();
  expect(await screen.findByText("BravoKiller")).toBeInTheDocument();

  stale.reject(new Error("stale reports failure"));
  await flush();

  expect(screen.getByText("BravoKiller")).toBeInTheDocument();
  expect(screen.queryByText(en.pages.player.reports.fetchError)).not.toBeInTheDocument();
});

test("does not record the previous player under the new route's platform", async () => {
  getPlayerData.mockImplementation((_platform, gameId) => Promise.resolve(rankPayload(gameId)));
  getPlayerReports.mockResolvedValue(reportsPayload("Nobody"));

  renderAt();
  await screen.findByText("PlayerA");
  addHistory.mockClear();

  fireEvent.click(screen.getByTestId("go-xbox-b"));
  await screen.findByText("PlayerB");
  await flush();

  const phantom = addHistory.mock.calls.find(([platform, gameId]) => platform === "xbox" && gameId === "PlayerA");
  expect(phantom).toBeUndefined();
  expect(addHistory).toHaveBeenCalledWith("xbox", "PlayerB", "PlayerB", null, null, null, null);
});

test("ignores a late rank response for the previous player", async () => {
  const staleRank = deferred();
  getPlayerData.mockImplementation((_platform, gameId) =>
    gameId === "PlayerA" ? staleRank.promise : Promise.resolve(rankPayload(gameId))
  );
  getPlayerReports.mockResolvedValue(reportsPayload("Nobody"));

  renderAt();
  await flush();

  fireEvent.click(screen.getByTestId("go-b"));
  await screen.findByText("PlayerB");
  const reportsCallsBeforeLateA = getPlayerReports.mock.calls.length;

  await act(async () => {
    staleRank.resolve(rankPayload("PlayerA"));
    await staleRank.promise;
  });
  await flush();

  expect(screen.getByText("PlayerB")).toBeInTheDocument();
  expect(screen.queryByText("PlayerA")).not.toBeInTheDocument();

  const reportsAfterLateA = getPlayerReports.mock.calls.slice(reportsCallsBeforeLateA);
  expect(reportsAfterLateA.map(([accountId]) => accountId)).not.toContain("account.PlayerA");
  expect(addHistory.mock.calls.map(([, id]) => id)).not.toContain("PlayerA");
});

test("a late name-only reports response does not supersede the account-id result", async () => {
  const lateNameOnly = deferred();
  getPlayerData.mockImplementation((_platform, gameId) => Promise.resolve(rankPayload(gameId)));
  getPlayerReports.mockImplementation((accountId) =>
    accountId ? Promise.resolve(reportsPayload("FromAccountId")) : lateNameOnly.promise
  );

  renderAt();
  await screen.findByText("PlayerA");
  openReportsTab();
  await screen.findByText("FromAccountId");

  await act(async () => {
    lateNameOnly.resolve(reportsPayload("FromNameOnly"));
    await lateNameOnly.promise;
  });
  await flush();

  expect(screen.getByText("FromAccountId")).toBeInTheDocument();
  expect(screen.queryByText("FromNameOnly")).not.toBeInTheDocument();
});

test("links a squadmate with a real account and leaves a bot as text", async () => {
  // The guard that matters everywhere names are listed: a PUBG lobby is mostly
  // AI and a bot's name reads exactly like a person's.
  const payload = rankPayload("PlayerA");
  payload.data.data.matches.items = [{
    id: "m1",
    teammates: [
      { accountId: "account.mate", name: "RealMate", kills: 2, damage: 300, placement: 3 },
      { accountId: "ai.9001", name: "Bot_Frank", kills: 0, damage: 10, placement: 3 },
    ],
  }];
  getPlayerData.mockResolvedValue(payload);
  getPlayerReports.mockResolvedValue({ data: { summary: {}, encounters: [] } });

  const { container } = renderAt();
  const squadTab = await screen.findByRole("tab", { name: en.pages.squad.tab });
  fireEvent.click(squadTab);

  const links = [...container.querySelectorAll(".player-squad-item a")];
  expect(links.map((a) => [a.textContent, a.getAttribute("href")]))
    .toEqual([["RealMate", "/player/steam/RealMate"]]);
  expect(container.textContent).toContain("Bot_Frank");
  // The link keeps the colour the row gave the name rather than antd's.
  expect(links[0].className).toContain("profile-link");
});

test("links both ends of a Twitch Reports encounter", async () => {
  // pubg.report answers with names and no account ids, so this is the one list
  // that cannot apply the bot guard -- and it links anyway, because a name with
  // no profile is a rarer cost here than no link at all.
  getPlayerData.mockResolvedValue(rankPayload("PlayerA"));
  getPlayerReports.mockResolvedValue({
    data: {
      summary: { kills: 1, deaths: 0 },
      encounters: [{
        id: "e1", type: "kill", killer: "PlayerA", victim: "SomeVictim",
        mode: "squad-fpp", map: "Erangel", distance: 120, timeDiff: "00:01:00",
        timeEvent: "", dateLabel: "today", links: {},
      }],
    },
  });

  const { container } = renderAt();
  await screen.findByRole("tab", { name: "Twitch Reports" });
  openReportsTab();
  await screen.findByText("SomeVictim");

  const links = [...container.querySelectorAll(".player-report-item__line a")];
  expect(links.map((a) => a.getAttribute("href")))
    .toEqual(["/player/steam/PlayerA", "/player/steam/SomeVictim"]);
});

const seasonPayload = (rankedInfo) => {
  const payload = rankPayload("PlayerA");
  payload.data.data.season = {
    id: "division.bro.official.pc-2018-42",
    label: "Season 42",
    isCurrentSeason: true,
    includesRanked: true,
    rankedInfo,
    stats: {},
    modes: {},
    breakdown: { normal: {}, ranked: {} },
  };
  return payload;
};

const crystalRankedInfo = (overrides = {}) => ({
  tier: "crystal",
  subTier: "1",
  label: "Crystal 1",
  mode: "squad-fpp",
  currentRankPoint: 2906,
  bestRankPoint: 3310,
  avgRank: 7.125,
  leaderboardRank: null,
  topPercentage: null,
  iconUrl: "/images/ranks/opgg/crystal-1.webp",
  iconFallbackUrl: "/images/ranks/opgg/crystal-1.webp",
  byMode: [],
  ...overrides,
});

const openSeasonTab = () => fireEvent.click(screen.getByRole("tab", { name: "Season" }));

test("does not turn missing ranked points into zero", async () => {
  getPlayerData.mockResolvedValue(seasonPayload(crystalRankedInfo({ currentRankPoint: null })));
  getPlayerReports.mockResolvedValue(reportsPayload("Nobody"));
  const { container } = renderAt();
  await screen.findByText("PlayerA");

  expect(container.querySelector(".player-rank-progress__details")).toHaveTextContent("No ranked RP data");
  openSeasonTab();
  expect(await screen.findByText("N/A RP")).toBeInTheDocument();
});

test("does not turn a missing percentile into Top 0%", async () => {
  getPlayerData.mockResolvedValue(seasonPayload(crystalRankedInfo()));
  getPlayerReports.mockResolvedValue(reportsPayload("Nobody"));
  renderAt();
  await screen.findByText("PlayerA");
  expect(screen.queryByText("Top 0%")).not.toBeInTheDocument();
  openSeasonTab();
  expect(screen.queryByText("Top 0%")).not.toBeInTheDocument();
});

test("preserves a reported zero RP and a reported percentile", async () => {
  getPlayerData.mockResolvedValue(seasonPayload(crystalRankedInfo({ currentRankPoint: 0, topPercentage: 0.25 })));
  getPlayerReports.mockResolvedValue(reportsPayload("Nobody"));
  const { container } = renderAt();
  await screen.findByText("PlayerA");

  expect(container.querySelector(".player-rank-progress__details strong")).toHaveTextContent("0 RP");
  expect(screen.getByText("Top 0.25%")).toBeInTheDocument();
  openSeasonTab();
  expect(await screen.findAllByText("Top 0.25%")).toHaveLength(2);
});

test("shows the average ranked placement in the rank badge", async () => {
  getPlayerData.mockResolvedValue(seasonPayload(crystalRankedInfo()));
  getPlayerReports.mockResolvedValue(reportsPayload("Nobody"));

  renderAt();
  await screen.findByText("PlayerA");
  openSeasonTab();

  const line = await screen.findByText("Avg place #7.1");
  expect(line).toBeInTheDocument();
  // The badge headlines one mode, so the hint may not claim every ranked match.
  expect(line).toHaveAttribute("title", "Average finishing place in this season's ranked squad-fpp matches");
});

test("omits the placement line when ranked reports no average", async () => {
  getPlayerData.mockResolvedValue(seasonPayload(crystalRankedInfo({ avgRank: null })));
  getPlayerReports.mockResolvedValue(reportsPayload("Nobody"));

  renderAt();
  await screen.findByText("PlayerA");
  openSeasonTab();

  // The badge itself is on screen -- the hero card and the season card both
  // name the tier -- so the missing line is the absence of a value rather than
  // an unrendered card.
  expect((await screen.findAllByText("Crystal 1")).length).toBeGreaterThan(0);
  expect(screen.queryByText(/Avg place/)).not.toBeInTheDocument();
});

test("the lifetime card shows travel, best game and pickups", async () => {
  // These six ride in gameModeStats and were mapped but never rendered.
  const payload = rankPayload("PlayerA");
  payload.data.data.segments = [{
    stats: {
      kd: { displayValue: "1.00", value: 1 },
      distanceOnFoot: { displayValue: "1,727 km", value: 1726585 },
      distanceByVehicle: { displayValue: "2,419 km", value: 2419202 },
      distanceSwum: { displayValue: "4.1 km", value: 4121 },
      weaponsAcquired: { displayValue: "9,238", value: 9238 },
      bestKillStreak: { displayValue: "6", value: 6 },
      bestGameKills: { displayValue: "23", value: 23 },
    },
  }];
  getPlayerData.mockResolvedValue(payload);
  getPlayerReports.mockResolvedValue(reportsPayload("Nobody"));

  const { container } = renderAt();
  await screen.findByText("PlayerA");

  const tiles = [...container.querySelectorAll(".player-stat-tile")].map((tile) => tile.textContent);
  expect(tiles).toContain("On foot1,727 km");
  expect(tiles).toContain("By vehicle2,419 km");
  expect(tiles).toContain("Swum4.1 km");
  expect(tiles).toContain("Best game23");
  expect(tiles).toContain("Best streak6");
  expect(tiles).toContain("Weapons picked up9,238");

  const dataCalls = getPlayerData.mock.calls.length;
  const reportCalls = getPlayerReports.mock.calls.length;
  act(() => setLanguage("ua"));

  const translatedTiles = [...container.querySelectorAll(".player-stat-tile")].map((tile) => tile.textContent);
  expect(translatedTiles).toContain("Пішки1\u00a0727\u00a0км");
  expect(translatedTiles).toContain("На транспорті2\u00a0419\u00a0км");
  expect(translatedTiles).toContain("Уплав4,1\u00a0км");
  expect(translatedTiles).toContain("Рекорд вбивств23");
  expect(translatedTiles).toContain("Рекордна серія6");
  expect(translatedTiles).toContain("Підібрано зброї9\u00a0238");
  expect(screen.getByRole("tab", { name: "Огляд" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("heading", { name: "Статистика за весь час" })).toBeInTheDocument();
  expect(container.querySelector(".player-rank-progress__details")).toHaveTextContent("Немає даних про RP");
  expect(getPlayerData).toHaveBeenCalledTimes(dataCalls);
  expect(getPlayerReports).toHaveBeenCalledTimes(reportCalls);
});

test("a stat the payload does not carry falls back rather than rendering blank", async () => {
  getPlayerData.mockResolvedValue(rankPayload("PlayerA"));
  getPlayerReports.mockResolvedValue(reportsPayload("Nobody"));

  const { container } = renderAt();
  await screen.findByText("PlayerA");

  const tiles = [...container.querySelectorAll(".player-stat-tile")].map((tile) => tile.textContent);
  expect(tiles).toContain("On foot0 m");
  expect(tiles).toContain("Best game0");
});

test("the loading state stands where the profile will be, not centred in an empty box", async () => {
  // The loader used to be one 120px bar centred in a height:50vh flex box, so
  // it sat well below the hero card it stood in for and the whole page jumped
  // up once the data landed.
  getPlayerData.mockReturnValue(new Promise(() => {}));
  getPlayerReports.mockReturnValue(new Promise(() => {}));

  const { container } = renderAt();

  const status = await screen.findByRole("status");
  expect(status).toHaveClass("playerpage--compact");
  expect(status.getAttribute("style")).toBeNull();
  expect(container.querySelector(".player-card--header")).not.toBeNull();
  expect(container.querySelector(".player-stat-grid")).not.toBeNull();
});
