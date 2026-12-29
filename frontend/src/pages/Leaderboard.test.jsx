import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { Link, MemoryRouter } from "react-router-dom";
import Leaderboard, { PAGE_SIZE } from "./Leaderboard";
import { ROUTE_META } from "../helpers/routeMeta";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";

const getLeaderboard = vi.fn();
const getSeasons = vi.fn();
const navigate = vi.fn();

vi.mock("../api/leaderboard", () => ({
  getLeaderboard: (...args) => getLeaderboard(...args),
  getSeasons: (...args) => getSeasons(...args),
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useNavigate: () => navigate };
});

const t = (k) => k;

const sampleEntries = [
  { rank: 1, accountId: "account.a", name: "Alpha", rankPoints: 6000, games: 100, wins: 20, winRatio: 0.2, kda: 5.5, avgRank: 4.2, avgKills: 6.1, avgDamage: 520, kills: 400 },
  { rank: 2, accountId: "account.b", name: "Bravo", rankPoints: 5200, games: 80, wins: 9, winRatio: 0.1125, kda: 4.1, avgRank: 7.0, avgKills: 3.4, avgDamage: 410, kills: 250 },
];

beforeEach(() => {
  getLeaderboard.mockReset();
  getSeasons.mockReset();
  navigate.mockReset();
  getSeasons.mockResolvedValue({ status: 200, data: { seasons: [{ id: "s-current", label: "Season #30", seasonNumber: 30 }], currentSeasonId: "s-current" } });
  getLeaderboard.mockResolvedValue({ status: 200, data: { platform: "pc-eu", gameMode: "squad-fpp", seasonId: "s-current", entries: sampleEntries } });
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/leaderboards"]}>
      <Leaderboard t={t} />
    </MemoryRouter>
  );

// The shell puts routeMeta's h1 inside #root and React then replaces the whole
// mount point. This page rendered its title as an h2, so after that swap it had
// no h1 at all -- and the heading in the file was not the heading on screen.
//
// Real translations, unlike every other case here: the `t` prop above echoes
// its key back, and so does react-switch-lang's own translator while no
// dictionary is registered, so nothing that returns a key can show that the
// words match. Registered inside the test and cleared after it, so the cases
// that do assert on keys keep working.
test("renders the same h1 the prerendered shell injects", () => {
  setTranslations({ en });
  setDefaultLanguage("en");
  try {
    const meta = ROUTE_META.find((route) => route.path === "/leaderboards");
    render(
      <MemoryRouter initialEntries={["/leaderboards"]}>
        <Leaderboard />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(meta.h1);
  } finally {
    setTranslations({});
  }
});

// The other half of the shared copy. The build renders this same component
// into leaderboards.html, so asserting the page shows it is what pins the file
// and the page to one source: the page had 43 crawlable words before it, and
// Google was putting the site footer in its search snippet instead.
test("renders the explainer the static file also carries", () => {
  setTranslations({ en });
  setDefaultLanguage("en");
  try {
    const { container } = render(
      <MemoryRouter initialEntries={["/leaderboards"]}>
        <Leaderboard />
      </MemoryRouter>
    );
    const about = en.pages.leaderboards.about;
    expect(container.textContent).toContain(about.lead);
    for (const section of Object.values(about).filter((v) => v && typeof v === "object")) {
      expect(container.textContent, section.heading).toContain(section.heading);
      expect(container.textContent, section.p1.slice(0, 30)).toContain(section.p1);
    }
    expect(container.querySelector(".leaderboard-intro")).not.toBeNull();
  } finally {
    setTranslations({});
  }
});

test("renders leaderboard rows from the API", async () => {
  renderPage();
  expect(await screen.findByText("Alpha")).toBeInTheDocument();
  expect(screen.getByText("Bravo")).toBeInTheDocument();
});

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};

// Renders with a real dictionary, for the cases that are about the words.
const renderIn = async (lang, run) => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage(lang);
  window.localStorage.setItem("lang", lang);
  try {
    await run(renderPage());
  } finally {
    window.localStorage.clear();
    setTranslations({});
    setDefaultLanguage("en");
    vi.useRealTimers();
  }
};

const boardAnswer = (extra = {}) => ({ status: 200, data: { entries: sampleEntries, ...extra } });
const meta = (container) => container.querySelector(".leaderboard-page__meta");

describe("the time beside the standings", () => {
  const NOON = new Date(2026, 11, 29, 12, 0);
  const at = (...parts) => new Date(...parts).getTime();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
  });
  afterEach(() => vi.useRealTimers());

  test("is when the copy was fetched, not when it reached the browser", async () => {
    getLeaderboard.mockResolvedValue(boardAnswer({ fetchedAt: at(2026, 11, 29, 10, 5) }));
    await renderIn("en", async ({ container }) => {
      await screen.findByText("Alpha");
      expect(meta(container)).toHaveTextContent(/^Showing 2 of 2Updated 10:05 AM$/);
    });
  });

  test.each([
    ["en", /Updated Dec 28, 10:05 AM$/],
    ["ua", /Оновлено 28 груд\., 10:05$/],
  ])("carries a date when the copy is from another day (%s)", async (lang, expected) => {
    getLeaderboard.mockResolvedValue(boardAnswer({ fetchedAt: at(2026, 11, 28, 10, 5) }));
    await renderIn(lang, async ({ container }) => {
      await screen.findByText("Alpha");
      expect(meta(container)).toHaveTextContent(expected);
    });
  });

  test("comes with a word when an older copy stands in for a new one", async () => {
    getLeaderboard.mockResolvedValue(boardAnswer({ fetchedAt: at(2026, 11, 26, 10, 5), stale: true }));
    await renderIn("en", async ({ container }) => {
      await screen.findByText("Alpha");
      expect(meta(container)).toHaveTextContent(`Updated Dec 26, 10:05 AM${en.pages.leaderboards.stale}`);
    });
  });

  test("is left out when the server does not say it", async () => {
    await renderIn("en", async ({ container }) => {
      await screen.findByText("Alpha");
      expect(meta(container)).toHaveTextContent(/^Showing 2 of 2$/);
    });
  });
});

describe("the season selector", () => {
  const season = (number) => ({
    id: `division.bro.official.pc-2018-${String(number).padStart(2, "0")}`,
    label: `Season #${number}`,
    seasonNumber: number,
  });
  const beta = { id: "division.bro.official.2017-beta", label: "Season 2017-beta", seasonNumber: null };
  const selector = (container) => container.querySelector(".leaderboard-page__season");
  const open = (container) => fireEvent.mouseDown(selector(container).querySelector(".ant-select-selector"));
  const options = () => [...document.querySelectorAll(".ant-select-item-option")].map((node) => node.textContent);

  beforeEach(() => {
    getSeasons.mockResolvedValue({
      status: 200,
      data: { seasons: [season(44), season(8), season(7), season(6), season(1), beta], currentSeasonId: season(44).id },
    });
  });

  test.each([
    ["en", ["Season #44", "Season #8", "Season #7"]],
    ["ua", ["Сезон #44", "Сезон #8", "Сезон #7"]],
  ])("offers only the seasons that have regional boards (%s)", async (lang, expected) => {
    await renderIn(lang, async ({ container }) => {
      await screen.findByText("Alpha");
      await waitFor(() => expect(selector(container)).toHaveTextContent(expected[0]));
      open(container);
      expect(options()).toEqual(expected);
    });
  });

  test("names the page's own word, not an id, for a season it does not offer", async () => {
    setTranslations({ en });
    try {
      const { container } = render(
        <MemoryRouter initialEntries={[`/leaderboards?season=${season(6).id}`]}>
          <Leaderboard />
        </MemoryRouter>,
      );
      await screen.findByText("Alpha");
      expect(selector(container)).toHaveTextContent(/^Season$/);
    } finally {
      setTranslations({});
    }
  });
});

test("every control and row checkbox says what it is for", async () => {
  await renderIn("en", async () => {
    await screen.findByText("Alpha");
    expect(screen.getByRole("combobox", { name: "Region" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Season" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Search player" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Compare Alpha" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Compare Bravo" })).toBeInTheDocument();
  });
});

describe("a board that did not load", () => {
  test("shows the error and nothing that reads like an empty board", async () => {
    getLeaderboard.mockResolvedValue({ status: 200, message: "Rate Limit Reached", code: "rate_limited" });
    const { container } = renderPage();
    expect(await screen.findByText("pages.leaderboards.error")).toBeInTheDocument();
    expect(screen.queryByText("pages.leaderboards.empty")).not.toBeInTheDocument();
    expect(container.querySelector(".ant-table")).toBeNull();
    expect(meta(container)).toHaveTextContent(/^$/);
  });

  test("is an error when the answer holds no standings at all", async () => {
    getLeaderboard.mockResolvedValue({ status: 200 });
    renderPage();
    expect(await screen.findByText("pages.leaderboards.error")).toBeInTheDocument();
  });

  test("is an empty board when PUBG has none for this season and mode", async () => {
    getLeaderboard.mockResolvedValue({ status: 200, message: "Not found", code: "not_found" });
    renderPage();
    expect(await screen.findByText("pages.leaderboards.empty")).toBeInTheDocument();
    expect(screen.queryByText("pages.leaderboards.error")).not.toBeInTheDocument();
  });

  // Asking again in a minute is no advice when the limit is a daily one.
  test("says so when the day's limit is used up", async () => {
    getLeaderboard.mockRejectedValue(Object.assign(new Error("Too much"), { status: 503, payload: { status: 503, code: "daily_limit" } }));
    renderPage();
    expect(await screen.findByText("pages.playerError.daily_limit.description")).toBeInTheDocument();
    expect(screen.queryByText("pages.leaderboards.error")).not.toBeInTheDocument();
  });

  test("a refresh keeps the standings on screen, also when it fails", async () => {
    const again = deferred();
    getLeaderboard.mockResolvedValueOnce(boardAnswer()).mockReturnValueOnce(again.promise);
    const { container } = renderPage();
    await screen.findByText("Alpha");
    fireEvent.click(screen.getByRole("button", { name: "pages.leaderboards.refresh" }));
    await waitFor(() => expect(getLeaderboard).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(container.querySelector(".skeleton--cell")).toBeNull();

    await act(async () => again.resolve({ status: 200, message: "Rate Limit Reached", code: "rate_limited" }));
    expect(screen.getByRole("alert")).toHaveTextContent("pages.leaderboards.notUpdated");
    expect(screen.getByText("Alpha")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "pages.leaderboards.refresh" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  test("a failed switch of region does not leave the old region's rows", async () => {
    getLeaderboard.mockImplementation((region) => (
      region === "pc-eu" ? Promise.resolve(boardAnswer()) : Promise.reject(new Error("Failed to fetch"))
    ));
    render(
      <MemoryRouter initialEntries={["/leaderboards"]}>
        <Link to="/leaderboards?platform=pc-kakao">Open Kakao</Link>
        <Leaderboard t={t} />
      </MemoryRouter>,
    );
    await screen.findByText("Alpha");
    fireEvent.click(screen.getByRole("link", { name: "Open Kakao" }));
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    expect(await screen.findByText("pages.leaderboards.error")).toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
  });
});

test("asks for a board once, even when the season list arrives after it", async () => {
  const seasons = deferred();
  getSeasons.mockReturnValue(seasons.promise);
  const board = await getLeaderboard();
  getLeaderboard.mockReset();
  // A second request would never be answered, so it would leave the skeleton up.
  getLeaderboard.mockResolvedValueOnce(board).mockReturnValue(new Promise(() => {}));
  const { container } = renderPage();
  await screen.findByText("Alpha");
  const checkboxes = screen.getAllByRole("checkbox");
  fireEvent.click(checkboxes[0]);
  fireEvent.click(checkboxes[1]);

  await act(async () => {
    seasons.resolve({ status: 200, data: { seasons: [{ id: "s-current", label: "Season #30", seasonNumber: 30 }], currentSeasonId: "s-current" } });
  });

  expect(screen.getByText("Alpha")).toBeInTheDocument();
  expect(container.querySelector(".skeleton--cell")).toBeNull();
  expect(screen.getByRole("button", { name: /pages.leaderboards.compare/ })).toBeInTheDocument();
  expect(getLeaderboard.mock.calls).toEqual([["pc-eu", "squad-fpp", null]]);
});

test("a language switch translates the page without asking for the board again", async () => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  try {
    renderPage();
    await screen.findByText("Alpha");
    await act(async () => setLanguage("ua"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(ua.pages.leaderboards.title);
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(getLeaderboard).toHaveBeenCalledTimes(1);
  } finally {
    setTranslations({});
    setDefaultLanguage("en");
  }
});

test("a late answer for the previous region does not replace the standings on screen", async () => {
  const europe = deferred();
  getLeaderboard.mockImplementation((region) => (
    region === "pc-eu"
      ? europe.promise
      : Promise.resolve({ status: 200, data: { entries: [{ ...sampleEntries[0], name: "KakaoRow" }] } })
  ));
  render(
    <MemoryRouter initialEntries={["/leaderboards"]}>
      <Link to="/leaderboards?platform=pc-kakao">Open Kakao</Link>
      <Leaderboard t={t} />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("link", { name: "Open Kakao" }));
  await screen.findByText("KakaoRow");

  await act(async () => {
    europe.resolve({ status: 200, data: { entries: [{ ...sampleEntries[0], name: "EuropeRow" }] } });
  });

  expect(screen.getByText("KakaoRow")).toBeInTheDocument();
  expect(screen.queryByText("EuropeRow")).not.toBeInTheDocument();
});

describe("table cells", () => {
  // jsdom answers false to every media query; the tier and ratio columns need a wide screen.
  const original = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = (query) => ({
      matches: true, media: query, onchange: null,
      addListener: () => {}, removeListener: () => {},
      addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    });
  });
  afterEach(() => { window.matchMedia = original; });

  const rowText = async (row) => {
    getLeaderboard.mockResolvedValue(boardAnswer({ entries: [{ ...sampleEntries[0], ...row }] }));
    const { container } = renderPage();
    await screen.findByText("Alpha");
    const headers = [...container.querySelectorAll(".ant-table-thead th")].map((th) => th.textContent);
    const cells = [...container.querySelectorAll(".ant-table-tbody tr.ant-table-row td")].map((td) => td.textContent);
    return (key) => cells[headers.indexOf(`pages.leaderboards.${key}`)];
  };

  test.each([
    ["Survivor", "1", "Survivor"],
    ["Master", "1", "Master"],
    ["Master", "0", "Master"],
    ["Diamond", "2", "Diamond 2"],
  ])("%s %s reads as %s", async (tier, subTier, expected) => {
    const cell = await rowText({ tier, subTier });
    expect(cell("tier")).toBe(expected);
    // The picture stands beside its name; reading both out says it twice.
    expect(document.querySelector(".leaderboard-page__tier-icon")).toHaveAttribute("alt", "");
  });

  test("an unknown ratio is a dash", async () => {
    const unknown = await rowText({ games: 0, winRatio: null, avgKills: null });
    expect([unknown("winRate"), unknown("avgKills")]).toEqual(["—", "—"]);
  });

  test("a real zero stays a number", async () => {
    const zero = await rowText({ games: 5, winRatio: 0, avgKills: 0 });
    expect([zero("winRate"), zero("avgKills")]).toEqual(["0.0%", "0.0"]);
  });
});

test("follows season changes in the URL and returns to the current season", async () => {
  getLeaderboard.mockImplementation((_platform, _mode, requestedSeason) => Promise.resolve({
    status: 200,
    data: { entries: [{ ...sampleEntries[0], name: requestedSeason === "s-old" ? "Old season row" : "Current season row" }] },
  }));
  render(
    <MemoryRouter initialEntries={["/leaderboards"]}>
      <Link to="/leaderboards?season=s-old">Open old season</Link>
      <Link to="/leaderboards">Open current season</Link>
      <Leaderboard t={t} />
    </MemoryRouter>,
  );
  await screen.findByText("Current season row");
  fireEvent.click(screen.getByRole("link", { name: "Open old season" }));
  await screen.findByText("Old season row");
  expect(getLeaderboard).toHaveBeenLastCalledWith("pc-eu", "squad-fpp", "s-old");
  fireEvent.click(screen.getByRole("link", { name: "Open current season" }));
  await screen.findByText("Current season row");
  expect(getLeaderboard).toHaveBeenLastCalledWith("pc-eu", "squad-fpp", null);
  expect(getSeasons).toHaveBeenCalledTimes(1);
});

test("filters rows by the debounced player search box", async () => {
  renderPage();
  await screen.findByText("Alpha");
  fireEvent.change(screen.getByPlaceholderText("pages.leaderboards.search"), { target: { value: "alp" } });
  await waitFor(() => {
    expect(screen.queryByText("Bravo")).not.toBeInTheDocument();
  });
  expect(screen.getByText("Alpha")).toBeInTheDocument();
});

test("a search without a match says so instead of calling the board empty", async () => {
  renderPage();
  await screen.findByText("Alpha");
  fireEvent.change(screen.getByPlaceholderText("pages.leaderboards.search"), { target: { value: "zulu" } });
  expect(await screen.findByText("pages.leaderboards.noMatch")).toBeInTheDocument();
  expect(screen.queryByText("pages.leaderboards.empty")).not.toBeInTheDocument();
});

test("refetches when the game mode changes", async () => {
  renderPage();
  await screen.findByText("Alpha");
  const soloRadio = screen.getByText("solo", { selector: "*" });
  fireEvent.click(soloRadio);
  await waitFor(() => {
    expect(getLeaderboard).toHaveBeenLastCalledWith("pc-eu", "solo", null);
  });
});

test("refetches when the refresh button is clicked", async () => {
  renderPage();
  await screen.findByText("Alpha");
  const before = getLeaderboard.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "pages.leaderboards.refresh" }));
  await waitFor(() => {
    expect(getLeaderboard.mock.calls.length).toBeGreaterThan(before);
  });
});

test("navigates to compare with the selected players", async () => {
  renderPage();
  await screen.findByText("Alpha");
  const checkboxes = screen.getAllByRole("checkbox");
  // select-all header is hidden, so row checkboxes start at index 0
  fireEvent.click(checkboxes[0]);
  fireEvent.click(checkboxes[1]);
  const compareBtn = await screen.findByRole("button", { name: /pages.leaderboards.compare/ });
  fireEvent.click(compareBtn);
  await waitFor(() => {
    expect(navigate).toHaveBeenCalled();
  });
  const dest = navigate.mock.calls[0][0];
  expect(dest).toContain("/compare?");
  expect(dest).toContain("steam%3AAlpha");
  expect(dest).toContain("steam%3ABravo");
});

test("players found through separate searches can be compared", async () => {
  renderPage();
  await screen.findByText("Alpha");
  const search = screen.getByPlaceholderText("pages.leaderboards.search");
  const pick = async (query, gone) => {
    fireEvent.change(search, { target: { value: query } });
    await waitFor(() => expect(screen.queryByText(gone)).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("checkbox"));
  };
  await pick("alp", "Bravo");
  await pick("bra", "Alpha");

  fireEvent.click(await screen.findByRole("button", { name: /pages.leaderboards.compare/ }));
  expect(decodeURIComponent(navigate.mock.calls[0][0])).toBe("/compare?p1=steam:Alpha&p2=steam:Bravo");
});

test.each([
  ["region", "?platform=pc-kakao"],
  ["mode", "?mode=solo"],
  ["season", "?season=s-old"],
])("another %s starts with nobody picked, also when it has the same players", async (_what, search) => {
  render(
    <MemoryRouter initialEntries={["/leaderboards"]}>
      <Link to={`/leaderboards${search}`}>Other board</Link>
      <Leaderboard t={t} />
    </MemoryRouter>,
  );
  await screen.findByText("Alpha");
  screen.getAllByRole("checkbox").forEach((box) => fireEvent.click(box));
  const compare = { name: /pages.leaderboards.compare/ };
  expect(screen.getByRole("button", compare)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("link", { name: "Other board" }));
  expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", compare)).not.toBeInTheDocument();
  await screen.findByText("Alpha");
  expect(screen.queryByRole("button", compare)).not.toBeInTheDocument();
  screen.getAllByRole("checkbox").forEach((box) => expect(box).not.toBeChecked());
});

test("a picked player who is gone after a refresh gives the place back", async () => {
  const [alpha, bravo] = sampleEntries;
  const charlie = { ...bravo, rank: 3, accountId: "account.c", name: "Charlie" };
  const delta = { ...bravo, rank: 4, accountId: "account.d", name: "Delta" };
  getLeaderboard
    .mockResolvedValueOnce(boardAnswer({ entries: [alpha, bravo, charlie, delta] }))
    .mockResolvedValueOnce(boardAnswer({ entries: [bravo, charlie, delta] }));
  await renderIn("en", async () => {
    await screen.findByText("Alpha");
    const box = (name) => screen.getByRole("checkbox", { name: `Compare ${name}` });
    for (const name of ["Alpha", "Bravo", "Charlie"]) fireEvent.click(box(name));
    expect(box("Delta")).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.queryByText("Alpha")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Compare \(2\)/ })).toBeInTheDocument();
    fireEvent.click(box("Delta"));
    fireEvent.click(screen.getByRole("button", { name: /Compare \(3\)/ }));
    expect(decodeURIComponent(navigate.mock.calls[0][0])).toBe("/compare?p1=steam:Bravo&p2=steam:Charlie&p3=steam:Delta");
  });
});

test("links a steam-region row to the steam shard", async () => {
  renderPage();
  const link = await screen.findByRole("link", { name: "Alpha" });
  expect(link).toHaveAttribute("href", "/player/steam/Alpha");
});

test("links a KAKAO-region row to the kakao shard, not steam", async () => {
  getLeaderboard.mockResolvedValue({
    status: 200,
    data: { platform: "pc-kakao", gameMode: "squad-fpp", seasonId: "s-current", entries: sampleEntries },
  });
  render(
    <MemoryRouter initialEntries={["/leaderboards?platform=pc-kakao"]}>
      <Leaderboard t={t} />
    </MemoryRouter>
  );
  const link = await screen.findByRole("link", { name: "Alpha" });
  expect(link).toHaveAttribute("href", "/player/kakao/Alpha");
});

test("compares selected players on the region's own shard", async () => {
  getLeaderboard.mockResolvedValue({
    status: 200,
    data: { platform: "pc-kakao", gameMode: "squad-fpp", seasonId: "s-current", entries: sampleEntries },
  });
  render(
    <MemoryRouter initialEntries={["/leaderboards?platform=pc-kakao"]}>
      <Leaderboard t={t} />
    </MemoryRouter>
  );
  await screen.findByText("Alpha");
  const checkboxes = screen.getAllByRole("checkbox");
  fireEvent.click(checkboxes[0]);
  fireEvent.click(checkboxes[1]);
  fireEvent.click(await screen.findByRole("button", { name: /pages.leaderboards.compare/ }));
  await waitFor(() => {
    expect(navigate).toHaveBeenCalled();
  });
  const dest = navigate.mock.calls[0][0];
  expect(dest).toContain("kakao%3AAlpha");
  expect(dest).not.toContain("steam%3A");
});

test("re-links rows when the region dropdown switches to KAKAO", async () => {
  renderPage();
  await screen.findByRole("link", { name: "Alpha" });

  fireEvent.mouseDown(document.querySelector(".leaderboard-page__platform .ant-select-selector"));
  fireEvent.click(await screen.findByText("PC · KAKAO"));

  await waitFor(() => {
    expect(getLeaderboard).toHaveBeenLastCalledWith("pc-kakao", "squad-fpp", null);
  });
  await waitFor(async () => {
    expect(await screen.findByRole("link", { name: "Alpha" })).toHaveAttribute("href", "/player/kakao/Alpha");
  });
  expect(getSeasons.mock.calls).toEqual([["pc-eu"], ["pc-kakao"]]);
});

// The render before any effect runs -- which is the frame the browser paints.
// renderToStaticMarkup is the only way to see it: it runs no effects, so what
// it returns is the component's initial state and nothing else.
//
// `loading` started as false, so that frame drew an empty table roughly 100px
// tall where 2,950px of standings belong, and the explainer below it sat at
// 602px before jumping to 3,500. One painted frame, and it was the whole of
// this page's remaining 0.23 CLS.
test("the first render already stands in for the standings, before any effect", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/leaderboards"]}>
      <Leaderboard t={t} />
    </MemoryRouter>,
  );
  expect(html).toContain("skeleton--cell");
  // antd's empty state. Its presence would mean a table with no rows rendered.
  expect(html).not.toContain("ant-table-placeholder");
});

test("the loading state keeps the standings table's own header and rows", async () => {
  // Ten 120px dashes stood in for a ten-column table, so the page rearranged
  // itself the moment the standings arrived.
  getLeaderboard.mockReturnValue(new Promise(() => {}));
  const { container } = renderPage();

  const status = await screen.findByRole("status");
  expect(status).toHaveTextContent("pages.leaderboards.loading");
  expect(container.querySelector(".leaderboard-page__table")).not.toBeNull();
  // The page's own columns, so the header the reader sees while waiting is the
  // header they keep. antd renders a measure copy of the row, hence the Set.
  const headers = new Set([...container.querySelectorAll(".ant-table-thead th")].map((th) => th.textContent));
  expect(headers).toContain("pages.leaderboards.rank");
  expect(headers).toContain("pages.leaderboards.player");
  expect(container.querySelectorAll(".ant-table-tbody tr.ant-table-row")).toHaveLength(PAGE_SIZE);
});

// The two halves of the same number. The skeleton drew ten rows while the
// table's first page is fifty, so everything below the standings -- the whole
// explainer and the footer -- dropped by forty rows the moment the data
// landed. That was 0.17 of this page's 0.35 CLS, measured with Lighthouse
// against the built page.
test("the skeleton reserves exactly the rows the first page will hold", async () => {
  const many = Array.from({ length: PAGE_SIZE + 12 }, (_, index) => ({
    rank: index + 1,
    accountId: `account.${index}`,
    name: `Player${index}`,
    rankPoints: 6000 - index,
    games: 10, wins: 1, winRatio: 0.1, kda: 1, avgRank: 5, avgKills: 1, avgDamage: 100, kills: 10,
  }));
  getLeaderboard.mockResolvedValue({
    status: 200,
    data: { platform: "pc-eu", gameMode: "squad-fpp", seasonId: "s-current", entries: many },
  });

  const { container } = renderPage();
  await screen.findByRole("link", { name: "Player0" });

  expect(container.querySelectorAll(".ant-table-tbody tr.ant-table-row")).toHaveLength(PAGE_SIZE);
});
