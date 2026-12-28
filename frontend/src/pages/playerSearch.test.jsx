import React, { Suspense, lazy } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { BrowserRouter, Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import Main from "./Main";
import Player from "./Player";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

const getPlayerSteamName = vi.fn();
const openNotification = vi.fn();

vi.mock("../api/player", () => ({
  getPlayerSteamName: (...args) => getPlayerSteamName(...args),
  getLiveSnapshot: async () => ({ data: null }),
  getRecentSearches: async () => ({ data: [] }),
}));

vi.mock("../component/Notification", () => ({
  default: (...args) => openNotification(...args),
}));

beforeEach(() => {
  getPlayerSteamName.mockReset();
  openNotification.mockReset();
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

// In the browser the router keeps the old page on screen until the code of the
// new one is there, so the box can still take an Enter after the address moved.
test("one search is one step in the history while the profile's code is loading", async () => {
  const Slow = lazy(() => new Promise(() => {}));
  window.history.pushState({}, "", "/");
  const before = window.history.length;
  render(
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<Main />} />
          <Route path="/player/:platform/:gameId" element={<Slow />} />
        </Routes>
      </Suspense>
    </BrowserRouter>,
  );
  type("Neo#1");
  pressEnter();
  await act(async () => {});
  pressEnter();
  pressEnter();
  expect(window.location.pathname).toBe("/player/steam/Neo%231");
  expect(window.history.length).toBe(before + 1);
  window.history.pushState({}, "", "/");
});

const LINK = "https://steamcommunity.com/id/kolya_ua";
const NUMBER = "76561198000000001";
const settle = () => act(async () => { await Promise.resolve(); });

const PAGES = [["the home page", "/", Main], ["the player page", "/player", Player]];

describe.each(PAGES)("a search from %s", (_name, path, Page) => {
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

describe.each(PAGES)("a Steam link pasted on %s", (_name, path, Page) => {
  const search = async (text) => {
    type(text);
    pressEnter();
    await settle();
  };

  test("is not advertised as a way to find any player", () => {
    renderAt(path, Page);
    expect(box().placeholder).toBe(en.pages.search.steam);
    expect(box().placeholder).not.toMatch(/url|link/i);
  });

  test("opens the name in its custom address and says that it is a guess", async () => {
    getPlayerSteamName.mockResolvedValue({ status: 200, data: "kolya_ua", steamId: NUMBER });
    renderAt(path, Page);
    await search(LINK);

    expect(getPlayerSteamName).toHaveBeenCalledWith(LINK);
    expect(place()).toBe("/player/steam/kolya_ua");
    expect(openNotification).toHaveBeenCalledTimes(1);
    const [kind, title, text] = openNotification.mock.calls[0];
    expect(kind).toBe("info");
    expect(title).toContain("kolya_ua");
    expect(text).toBe(en.pages.search.steamLink.guess);
  });

  // The second answer is what a server from before the split sends.
  test.each([
    ["an id of its own", { status: 200, data: null, steamId: NUMBER }],
    ["the id in place of the name", { status: 200, data: NUMBER }],
  ])("that has only a number shows how to search instead of opening a profile: %s", async (_case, answer) => {
    getPlayerSteamName.mockResolvedValue(answer);
    renderAt(path, Page);
    await search(`https://steamcommunity.com/profiles/${NUMBER}`);

    expect(place()).toBe(path);
    expect(screen.getByRole("alert")).toHaveTextContent(en.pages.playerError.elsewhere.steamId);
    expect(box()).toHaveValue(`https://steamcommunity.com/profiles/${NUMBER}`);
  });

  test("with no profile behind it says so", async () => {
    getPlayerSteamName.mockResolvedValue({ status: 200, data: null, steamId: null });
    renderAt(path, Page);
    await search(LINK);
    expect(place()).toBe(path);
    expect(screen.getByRole("alert")).toHaveTextContent(en.pages.search.steamLink.notFound);
  });

  test.each([
    ["an error inside a 200", () => Promise.resolve({ status: 200, message: "Steam profile request failed: 503", code: "unavailable" })],
    ["a refused request", () => Promise.reject(Object.assign(new Error("Too many requests"), { status: 429 }))],
    ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("is not called missing when it could not be checked: %s", async (_case, answer) => {
    getPlayerSteamName.mockImplementation(answer);
    renderAt(path, Page);
    await search(LINK);
    expect(place()).toBe(path);
    expect(screen.getByRole("alert")).toHaveTextContent(en.pages.search.steamLink.failed);
  });

  test("drops its message as soon as the visitor types again", async () => {
    getPlayerSteamName.mockResolvedValue({ status: 200, data: null });
    renderAt(path, Page);
    await search(LINK);
    type("Neo");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("is asked about once, however often Enter is pressed", async () => {
    getPlayerSteamName.mockReturnValue(new Promise(() => {}));
    renderAt(path, Page);
    await search(LINK);
    pressEnter();
    pressEnter();
    expect(getPlayerSteamName).toHaveBeenCalledTimes(1);
  });

  test("does not move a visitor who has already left", async () => {
    let answer;
    getPlayerSteamName.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderAt(path, Page);
    await search(LINK);
    fireEvent.click(screen.getByText("to help"));
    await act(async () => { answer({ status: 200, data: "kolya_ua" }); });
    expect(place()).toBe("/help");
    expect(openNotification).not.toHaveBeenCalled();
  });

  test("is read only for Steam", async () => {
    renderAt(path, Page);
    fireEvent.click(screen.getByRole("radio", { name: "Xbox" }));
    await search("Neo");
    expect(place()).toBe("/player/xbox/Neo");
    expect(getPlayerSteamName).not.toHaveBeenCalled();
  });
});

test("the search field speaks Ukrainian too", () => {
  setLanguage("ua");
  renderAt("/", Main);
  expect(box().placeholder).toBe(ua.pages.search.steam);
  fireEvent.click(screen.getByRole("radio", { name: "PlayStation" }));
  expect(box().placeholder).toBe(ua.pages.search.psn);
});
