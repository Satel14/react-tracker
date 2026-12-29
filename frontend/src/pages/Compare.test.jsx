import React from "react";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import { BrowserRouter, Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import Compare from "./Compare";

const getPlayerData = vi.fn();
const resolvePlayers = vi.fn();

vi.mock("../api/player", () => ({
  getPlayerData: (...args) => getPlayerData(...args),
  resolvePlayers: (...args) => resolvePlayers(...args),
}));

vi.mock("../component/Notification", () => ({ default: () => {} }));

setTranslations({ en, ua });
setDefaultLanguage("en");

beforeEach(() => {
  getPlayerData.mockReset();
  resolvePlayers.mockReset();
  resolvePlayers.mockResolvedValue({ status: 200, data: { resolved: [], missing: [] } });
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
});

const statCell = (value) => ({ value, displayValue: String(value) });

const payloadFor = (handle, stats) => ({
  status: 200,
  data: {
    platformInfo: {
      platformSlug: "steam",
      platformUserId: `account.${handle}`,
      platformUserHandle: handle,
    },
    segments: [{ stats }],
    season: {},
  },
});

const renderCompare = (search = "?p1=steam:A&p2=steam:B") =>
  render(
    <MemoryRouter initialEntries={[`/compare${search}`]}>
      <Compare />
    </MemoryRouter>
  );

const flush = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

test("encodes a Steam URL used as a slot's profile identifier", async () => {
  const id = "https://steamcommunity.com/id/Example";
  getPlayerData.mockResolvedValue(payloadFor("Example", { wins: statCell(1) }));
  renderCompare(`?p1=${encodeURIComponent(`steam:${id}`)}`);
  const link = await screen.findByRole("link", { name: /Example/ });
  expect(link.getAttribute("href")).toBe(`/player/steam/${encodeURIComponent(id)}`);
});

test("reports a rate-limited slot as a rate limit, not as a missing player", async () => {
  getPlayerData.mockResolvedValue({ status: 200, message: "Rate Limit Reached" });

  renderCompare();

  expect(await screen.findAllByText("Too many lookups in the last minute")).toHaveLength(2);
  expect(screen.queryByText("Player not found")).not.toBeInTheDocument();
});

test("still reports a genuinely missing player as not found", async () => {
  getPlayerData.mockResolvedValue({ status: 200, message: "Player not found" });

  renderCompare();

  expect(await screen.findAllByText("Player not found")).toHaveLength(2);
});

test("keeps loaded profiles and issues no new requests when the columns are swapped", async () => {
  getPlayerData.mockImplementation((_platform, id) =>
    Promise.resolve(payloadFor(id, { wins: statCell(id === "A" ? 5 : 3) }))
  );

  renderCompare();

  await screen.findByText("A");
  await screen.findByText("B");
  expect(getPlayerData).toHaveBeenCalledTimes(2);
  expect(resolvePlayers).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByText("Swap"));
  await flush();

  expect(getPlayerData).toHaveBeenCalledTimes(2);
  expect(resolvePlayers).toHaveBeenCalledTimes(1);
  expect(screen.getByText("A")).toBeInTheDocument();
  expect(screen.getByText("B")).toBeInTheDocument();
  expect(screen.getByText("5")).toBeInTheDocument();
});

test("highlights nobody when both players tie on a stat", async () => {
  getPlayerData.mockImplementation((_platform, id) =>
    Promise.resolve(payloadFor(id, { wins: statCell(7) }))
  );

  const { container } = renderCompare();

  await screen.findByText("A");
  await screen.findByText("B");
  await flush();

  expect(container.querySelectorAll(".compare-cell--winner")).toHaveLength(0);
});

test("highlights nobody when only one column produced a value", async () => {
  getPlayerData.mockImplementation((_platform, id) =>
    id === "A"
      ? Promise.resolve(payloadFor(id, { wins: statCell(5) }))
      : Promise.resolve({ status: 200, message: "Player not found" })
  );

  const { container } = renderCompare();

  await screen.findByText("A");
  await flush();

  expect(container.querySelectorAll(".compare-cell--winner")).toHaveLength(0);
});

test("highlights the single best column when the values differ", async () => {
  getPlayerData.mockImplementation((_platform, id) =>
    Promise.resolve(payloadFor(id, { wins: statCell(id === "A" ? 5 : 3) }))
  );

  const { container } = renderCompare();

  await screen.findByText("A");
  await screen.findByText("B");
  await flush();

  const winners = container.querySelectorAll(".compare-cell--winner");
  expect(winners).toHaveLength(1);
  expect(winners[0]).toHaveTextContent("5");
});

const columns = (container) => [...container.querySelectorAll(".compare-column")];

test("a failed column can be asked for again without touching the others", async () => {
  let failing = true;
  getPlayerData.mockImplementation((_platform, id) =>
    id === "B" && failing
      ? Promise.resolve({ status: 200, message: "Something broke" })
      : Promise.resolve(payloadFor(id, { wins: statCell(id === "A" ? 5 : 3) }))
  );
  const { container } = renderCompare();
  await screen.findByText("A");
  const [, failed] = columns(container);
  const again = await within(failed).findByRole("button", { name: en.pages.playerError.retry });
  expect(getPlayerData).toHaveBeenCalledTimes(2);

  failing = false;
  fireEvent.click(again);
  expect(within(failed).getByRole("status")).toBeInTheDocument();
  expect(await within(failed).findByText("B")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(getPlayerData.mock.calls.slice(2).map(([, id]) => id)).toEqual(["B"]);
  expect(container.querySelector(".compare-cell--winner")).toHaveTextContent("5");
});

test("a request that broke off is a connection problem, with a way to repeat it", async () => {
  getPlayerData.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(payloadFor("A", { wins: statCell(5) }));
  renderCompare("?p1=steam:A");
  expect(await screen.findByText(en.pages.playerError.network.title)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: en.pages.playerError.retry }));
  expect(await screen.findByText("A")).toBeInTheDocument();
});

const refused = (details) => () => Promise.reject(Object.assign(new Error("boom"), details));

test.each([
  ["the code of an answer", () => Promise.resolve({ status: 200, message: "boom", code: "unavailable" }), "unavailable"],
  ["the code of a refused request", refused({ status: 503, payload: { code: "busy" } }), "busy"],
  ["the status of a refused request", refused({ status: 422, payload: null }), "not_found"],
])("a failed column goes by %s, and wants no toast on top", async (_what, answer, code) => {
  getPlayerData.mockImplementation(answer);
  renderCompare("?p1=steam:A");
  expect(await screen.findByText(en.pages.playerError[code].title)).toBeInTheDocument();
  expect(getPlayerData.mock.calls).toEqual([["steam", "A", null, { notify: false }]]);
});

test("removing a column while the names are looked up asks for each of the others once", async () => {
  const answers = [];
  resolvePlayers.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
  getPlayerData.mockReturnValue(new Promise(() => {}));
  const { container } = renderCompare("?p1=steam:A&p2=steam:B&p3=steam:C");
  await flush();
  expect(getPlayerData).not.toHaveBeenCalled();

  fireEvent.click(within(columns(container)[0]).getByRole("button", { name: en.pages.compare.remove }));
  await act(async () => answers.forEach((resolve) => resolve({ status: 200, data: { resolved: [], missing: [] } })));
  expect(getPlayerData.mock.calls.map(([, id]) => id)).toEqual(["B", "C"]);
});

test("removing a column does not ask again for the ones still loading, and late answers find their column", async () => {
  const answers = {};
  getPlayerData.mockImplementation((_platform, id) => new Promise((resolve) => { answers[id] = resolve; }));
  const { container } = renderCompare("?p1=steam:A&p2=steam:B&p3=steam:C");
  await flush();
  fireEvent.click(within(columns(container)[0]).getByRole("button", { name: en.pages.compare.remove }));
  await flush();
  expect(getPlayerData).toHaveBeenCalledTimes(3);

  await act(async () => {
    answers.C(payloadFor("C", { wins: statCell(3) }));
    answers.A(payloadFor("A", { wins: statCell(9) }));
    answers.B(payloadFor("B", { wins: statCell(5) }));
  });
  expect(columns(container).map((column) => column.querySelector("strong").textContent)).toEqual(["B", "C"]);
  expect(container.querySelector(".compare-cell--winner")).toHaveTextContent("5");
});

describe("Back", () => {
  const app = (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<output>home page</output>} />
        <Route path="/favorites" element={<Link to="/compare?p1=steam:A">compare</Link>} />
        <Route path="/compare" element={<Compare />} />
      </Routes>
    </BrowserRouter>
  );
  const startAt = (url) => window.history.replaceState(null, "", url);
  beforeEach(() => getPlayerData.mockResolvedValue(payloadFor("A", { wins: statCell(1) })));
  afterEach(() => startAt("/"));

  test("leads to the home page when the link was opened from outside", async () => {
    startAt("/compare?p1=steam:A&p2=steam:B");
    render(app);
    fireEvent.click(await screen.findByText("Swap"));
    await flush();
    fireEvent.click(screen.getByText("Back"));
    expect(await screen.findByText("home page")).toBeInTheDocument();
  });

  test("returns to the page the visitor came from", async () => {
    startAt("/favorites");
    render(app);
    fireEvent.click(screen.getByText("compare"));
    fireEvent.click(await screen.findByText("Back"));
    expect(await screen.findByText("compare")).toBeInTheDocument();
  });
});

describe.each([["en", en], ["ua", ua]])("in %s", (lang, words) => {
  beforeEach(() => setLanguage(lang));
  afterEach(() => setLanguage("en"));

  test("every row is named as on the profile, and the numbers say what they count", async () => {
    getPlayerData.mockImplementation((_platform, id) => Promise.resolve(payloadFor(id, { wins: statCell(5) })));
    const { container } = renderCompare();
    await screen.findByText("A");
    const { stats, rank } = words.pages.player;
    expect([...container.querySelectorAll(".compare-row__label")].map((label) => label.textContent)).toEqual([
      stats.matchesPlayed, stats.wins, stats.kd, stats.wlPercentage, stats.top10Rate, stats.avgDamage,
      stats.killsPerMatch, stats.headshotRate, stats.kills, stats.longestKill, stats.top10s, stats.timePlayed,
    ]);
    expect(screen.getByText(words.pages.compare.scope)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(words.pages.compare.title);
    expect(screen.getAllByAltText(rank.unranked)).toHaveLength(2);
  });
});

test("a rank PUBG did not answer about is not shown as unranked", async () => {
  const answer = payloadFor("A", { wins: statCell(5) });
  getPlayerData.mockResolvedValue({ ...answer, data: { ...answer.data, unanswered: ["ranked"] } });
  const { container } = renderCompare("?p1=steam:A");
  await screen.findByText("A");
  expect(container.querySelector(".compare-column__rank")).toBeNull();
});

test("a player given by account id is shown and linked by the current name", async () => {
  getPlayerData.mockResolvedValue(payloadFor("NewName", { wins: statCell(1) }));
  const id = "account.fa405e76bea343a59dc8bc4d3cece7a6";
  const { container } = renderCompare(`?p1=steam:${id}`);
  const link = await screen.findByRole("link", { name: /NewName/ });
  expect(link).toHaveAttribute("href", "/player/steam/NewName");
  expect(container.innerHTML).not.toContain(id);
});

test("without players the page leads to the favourites with a real button", () => {
  render(
    <MemoryRouter initialEntries={["/compare"]}>
      <Routes>
        <Route path="/compare" element={<Compare />} />
        <Route path="/favorites" element={<output>favourites page</output>} />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(en.pages.compare.title);
  fireEvent.click(screen.getByRole("button", { name: en.pages.compare.goFavorites }));
  expect(screen.getByText("favourites page")).toBeInTheDocument();
});

test("a loading column stands where its profile row will be", async () => {
  // The placeholder was five 120px dashes centred in the column head, nothing
  // like the 56px avatar, name block and rank badge that replace them.
  getPlayerData.mockReturnValue(new Promise(() => {}));
  renderCompare("?p1=steam:A");

  const profile = await screen.findByRole("status");
  expect(profile).toHaveClass("compare-column__profile");
  // Both tiles are sized by rules scoped to .compare-column__profile, so the
  // loading row is exactly as tall as the row that replaces it.
  expect(profile.querySelector(".skeleton--avatar")).not.toBeNull();
  expect(profile.querySelector(".skeleton--badge")).not.toBeNull();
});
