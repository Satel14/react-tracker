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
const profileCodeAsked = vi.fn();

vi.mock("../api/player", () => ({
  getPlayerSteamName: (...args) => getPlayerSteamName(...args),
  getLiveSnapshot: async () => ({ data: null }),
  getRecentSearches: async () => ({ data: [] }),
}));

vi.mock("../component/Notification", () => ({
  default: (...args) => openNotification(...args),
}));

vi.mock("./PlayerPage", () => {
  profileCodeAsked();
  return { default: () => null };
});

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

const LINK = "https://steamcommunity.com/id/kolya_ua";
const NUMBER = "76561198000000001";
const settle = () => act(async () => { await Promise.resolve(); });
const isBusy = () => screen.getByRole("button", { name: en.other.words.viewStats }).getAttribute("aria-busy") === "true";
const askSlowly = () => {
  let answer;
  getPlayerSteamName.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  return () => act(async () => { answer({ status: 200, data: "kolya_ua" }); });
};

// Until the code of the new page is there React keeps the old one, on screen or
// hidden as the router is set, so the box lives on after the address moved.
describe.each([
  ["pages change in a transition", undefined],
  ["pages change at once", false],
])("while the code of the next page is loading, %s", (_name, useTransitions) => {
  const Slow = lazy(() => new Promise(() => {}));

  beforeEach(() => {
    window.history.pushState({}, "", "/");
    render(
      <BrowserRouter useTransitions={useTransitions}>
        <Link to="/">home</Link>
        <Link to="/leaderboards">to the leaderboards</Link>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<Main />} />
            <Route path="*" element={<Slow />} />
          </Routes>
        </Suspense>
      </BrowserRouter>,
    );
  });
  afterEach(() => window.history.pushState({}, "", "/"));

  test("one search is one step in the history", async () => {
    const before = window.history.length;
    type("Neo#1");
    pressEnter();
    await settle();
    pressEnter();
    pressEnter();
    expect(window.location.pathname).toBe("/player/steam/Neo%231");
    expect(window.history.length).toBe(before + 1);
  });

  test.each([
    ["Back", () => new Promise((resolve) => {
      window.addEventListener("popstate", resolve, { once: true });
      window.history.back();
    })],
    ["the logo", async () => { fireEvent.click(screen.getByText("home")); }],
  ])("the button stops waiting for a profile the visitor gave up with %s", async (_way, giveUp) => {
    type("Neo");
    pressEnter();
    await settle();
    expect(isBusy()).toBe(true);
    await act(giveUp);
    expect(window.location.pathname).toBe("/");
    expect(isBusy()).toBe(false);
  });

  test("a Steam link does not pull the visitor back from the page they chose", async () => {
    const answer = askSlowly();
    type(LINK);
    pressEnter();
    fireEvent.click(screen.getByText("to the leaderboards"));
    await answer();
    expect(window.location.pathname).toBe("/leaderboards");
    expect(openNotification).not.toHaveBeenCalled();
  });
});

test("the profile's code is asked for as soon as the box is used", async () => {
  renderAt("/", Main);
  expect(profileCodeAsked).not.toHaveBeenCalled();
  fireEvent.focus(box());
  await vi.waitFor(() => expect(profileCodeAsked).toHaveBeenCalled());
});

const PAGES = [["the home page", "/", Main], ["the player page", "/player", Player]];

describe.each(PAGES)("a search from %s", (_name, path, Page) => {
  test("opens the profile at once", () => {
    renderAt(path, Page);
    type("Neo");
    pressEnter();
    expect(place()).toBe("/player/steam/Neo");
  });

  test("leaves out the spaces a phone keyboard adds", () => {
    renderAt(path, Page);
    type(" Neo ");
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
    const [kind, title, text, { duration }] = openNotification.mock.calls[0];
    expect(kind).toBe("info");
    expect(title).toContain("kolya_ua");
    expect(text).toBe(en.pages.search.steamLink.guess);
    // Seconds. A lookup may take ten, and the notice has to be there after it.
    expect(duration).toBeGreaterThanOrEqual(15);
  });

  test("leaves no notice behind for the next search", async () => {
    const closeNotice = vi.fn();
    openNotification.mockReturnValue(closeNotice);
    getPlayerSteamName.mockResolvedValue({ status: 200, data: "kolya_ua", steamId: NUMBER });
    renderAt(path, Page);
    await search(LINK);
    expect(closeNotice).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("back"));
    expect(place()).toBe(path);
    expect(closeNotice).toHaveBeenCalledTimes(1);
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
    expect(isBusy()).toBe(false);
  });

  test.each([
    ["the server found none", () => Promise.resolve({ status: 200, data: null, steamId: null })],
    ["the server refused the text", () => Promise.reject(Object.assign(new Error("Invalid request"), { status: 422 }))],
  ])("with no profile behind it says so: %s", async (_case, answer) => {
    getPlayerSteamName.mockImplementation(answer);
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
    const answer = askSlowly();
    renderAt(path, Page);
    await search(LINK);
    fireEvent.click(screen.getByText("to help"));
    await answer();
    expect(place()).toBe("/help");
    expect(openNotification).not.toHaveBeenCalled();
  });

  test.each([
    ["types another name", () => type("Neo")],
    ["picks another platform", () => fireEvent.click(screen.getByRole("radio", { name: "Xbox" }))],
  ])("is forgotten when the visitor %s before the answer", async (_case, change) => {
    const answer = askSlowly();
    renderAt(path, Page);
    await search(LINK);
    expect(isBusy()).toBe(true);
    change();
    expect(isBusy()).toBe(false);
    await answer();
    expect(place()).toBe(path);
    expect(openNotification).not.toHaveBeenCalled();
  });

  test("is read only for Steam", async () => {
    renderAt(path, Page);
    fireEvent.click(screen.getByRole("radio", { name: "Xbox" }));
    await search(LINK);
    expect(place()).toBe(`/player/xbox/${encodeURIComponent(LINK)}`);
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
