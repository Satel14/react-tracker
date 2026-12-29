import React from "react";
import { act, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import Main from "./Main";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

const getLiveSnapshot = vi.fn();

vi.mock("../api/player", () => ({
  getPlayerSteamName: vi.fn(),
  getLiveSnapshot: (...args) => getLiveSnapshot(...args),
}));
vi.mock("../component/HistoryChecking", () => ({ default: () => null }));

const MINUTE = 60 * 1000;

const snapshot = (season = {}, online = 120462) => ({
  status: 200,
  data: {
    playersOnline: { value: online, source: "steam" },
    season: { id: "division.bro.official.pc-2018-44", label: "Season #44", number: 44, endsInDays: 9, isEstimated: false, ...season },
  },
});

let visibility = "visible";
const show = (state) => {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeAll(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});

afterAll(() => { delete document.visibilityState; });

beforeEach(() => {
  visibility = "visible";
  getLiveSnapshot.mockReset();
  window.localStorage.clear();
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
});

afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
  setTranslations({});
});

const renderIn = async (language) => {
  window.localStorage.setItem("lang", language);
  setLanguage(language);
  const view = render(<MemoryRouter><Main /></MemoryRouter>);
  await act(async () => {});
  return view;
};

const season = ({ container }) => container.querySelector(".mainpage_left__stats__seasonend").textContent;
const online = ({ container }) => container.querySelector(".mainpage_left__stats__playeronline").textContent;

describe("the live card", () => {
  test.each([
    ["en", 1, "Season 44Ends in: 1 day"],
    ["en", 9, "Season 44Ends in: 9 days"],
    ["en", 0, "Season 44Ends in: 0 days"],
    ["ua", 1, "Сезон 44До кінця: 1 день"],
    ["ua", 3, "Сезон 44До кінця: 3 дні"],
    ["ua", 9, "Сезон 44До кінця: 9 днів"],
    ["ua", 12, "Сезон 44До кінця: 12 днів"],
    ["ua", 22, "Сезон 44До кінця: 22 дні"],
  ])("names the season and counts the days in %s: %i", async (language, endsInDays, expected) => {
    getLiveSnapshot.mockResolvedValue(snapshot({ endsInDays }));
    expect(season(await renderIn(language))).toBe(expected);
  });

  test("marks a countdown that is only an estimate", async () => {
    getLiveSnapshot.mockResolvedValue(snapshot({ isEstimated: true }));
    expect(season(await renderIn("en"))).toBe("Season 44Ends in: ~ 9 days");
  });

  test("does not make up a season it was not told", async () => {
    getLiveSnapshot.mockResolvedValue(snapshot({ label: null, number: null, endsInDays: null }));
    expect(season(await renderIn("en"))).toBe("SeasonEnds in: N/A");
  });

  test.each([["en", "120,462"], ["ua", "120\u00a0462"]])("writes the number of players the way %s does", async (language, expected) => {
    getLiveSnapshot.mockResolvedValue(snapshot());
    expect(online(await renderIn(language))).toContain(expected);
  });
});

describe("the live card's requests", () => {
  const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  test("come once a minute while the tab is on screen", async () => {
    vi.useFakeTimers();
    getLiveSnapshot.mockResolvedValue(snapshot());
    await renderIn("en");
    await wait(2 * MINUTE);
    expect(getLiveSnapshot).toHaveBeenCalledTimes(3);
  });

  test("stop in a hidden tab and catch up when it is opened again", async () => {
    vi.useFakeTimers();
    getLiveSnapshot.mockResolvedValue(snapshot());
    await renderIn("en");
    show("hidden");
    await wait(60 * MINUTE);
    expect(getLiveSnapshot).toHaveBeenCalledTimes(1);

    await act(async () => show("visible"));
    expect(getLiveSnapshot).toHaveBeenCalledTimes(2);
  });

  test("are not repeated by a quick look at another tab", async () => {
    vi.useFakeTimers();
    getLiveSnapshot.mockResolvedValue(snapshot());
    await renderIn("en");
    await wait(10 * 1000);
    show("hidden");
    await wait(10 * 1000);
    await act(async () => show("visible"));
    expect(getLiveSnapshot).toHaveBeenCalledTimes(1);
  });

  test("end with the page", async () => {
    vi.useFakeTimers();
    getLiveSnapshot.mockResolvedValue(snapshot());
    const { unmount } = await renderIn("en");
    unmount();
    await wait(5 * MINUTE);
    show("visible");
    expect(getLiveSnapshot).toHaveBeenCalledTimes(1);
  });
});
