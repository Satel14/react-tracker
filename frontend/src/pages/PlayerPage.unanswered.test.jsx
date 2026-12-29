import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import {
  S43, S44, accountOf, browserStubs, extrasOf, found, matchOf, openProfile, openTab, pane, profileOf, reply, seasonOf, settle, stat, stubApi, weaponOf,
} from "./PlayerPage.harness";

vi.mock("../component/Notification", () => ({ default: vi.fn() }));
vi.mock("./MapsTab", () => ({ default: () => <p>maps of the player</p> }));

const texts = en.pages.player.unanswered;

beforeEach(() => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage("en");
  window.localStorage.clear();
  browserStubs();
});

const open = (overrides) => {
  const api = stubApi({ rank: (body) => found(profileOf(body.gameId, overrides)) });
  return openProfile().then(() => api);
};
const header = () => within(document.querySelector(".player-card--header"));
const badge = (label) => within(pane()).getByText(label, { selector: ".player-meta-badge span" }).parentElement.querySelector("strong").textContent;
const seasonMenu = () => pane().querySelector(".player-season-select");

const normalOnly = seasonOf(S44, {
  includesRanked: false,
  rankedInfo: null,
  stats: { matchesPlayed: stat(60), wins: stat(4), kills: stat(100) },
  modes: { squad: { stats: { matchesPlayed: stat(60), wins: stat(4) } } },
  breakdown: { normal: { matchesPlayed: stat(60) }, ranked: null },
});

test("a name PUBG did not send is the saved one, or said to be unknown, never an account id", async () => {
  const id = accountOf("Neo");
  const nameless = { platformInfo: { platformSlug: "steam", platformUserId: id, platformUserHandle: id }, unanswered: ["matches"] };
  const shownName = () => document.querySelector(".player-identity__name").textContent;

  document.title = "PUBG player stats";
  stubApi({ rank: () => found(profileOf("Neo", nameless)) });
  const { unmount } = await openProfile(`/player/steam/${id}`, { wait: false });
  await settle();
  expect(shownName()).toBe(en.pages.favorites.nameless);
  expect(document.title).toBe("PUBG player stats");
  unmount();

  window.localStorage.setItem("favorites", JSON.stringify({ [`steam:${id}`]: { id: `steam:${id}`, gameId: id, accountId: id, nickname: "Neo", platform: "steam", addedAt: 1 } }));
  const api = stubApi({ rank: () => found(profileOf("Neo", nameless)), reports: () => reply({ status: 200, data: { encounters: [], summary: {} } }) });
  await openProfile(`/player/steam/${id}`, { wait: false });
  await settle();
  expect(shownName()).toBe("Neo");
  expect(document.title, "the address has only the id").toBe("Neo - PUBG stats, ranked RP and match history");
  expect(document.querySelector('link[rel="canonical"]').href).toBe("https://www.pubgtracker.top/player/steam/Neo");
  openTab("Twitch Reports");
  await waitFor(() => expect(api.to("reports")[0].body.playerName).toBe("Neo"));
});

test("Ukrainian counts take the form the number asks for", async () => {
  setLanguage("ua");
  const mate = (name) => ({ accountId: accountOf(name), name, kills: 1, damage: 1500 });
  const items = [["m1", ["Trinity", "Morpheus"]], ["m2", ["Trinity"]], ["m3", ["Trinity"]]]
    .map(([id, names]) => matchOf(id, { teammates: names.map(mate) }));
  stubApi({
    rank: (body) => found(profileOf(body.gameId, { matches: { summary: { total: 3 }, items } })),
    extras: () => reply({ status: 200, data: extrasOf({ weaponMastery: [weaponOf("M416"), weaponOf("AKM")] }) }),
  });
  await openProfile();
  await settle();
  openTab(ua.pages.squad.tab);
  expect(pane().textContent).toContain("3 спільні матчі");
  openTab(ua.pages.weapons.tab);
  expect(pane().textContent).toContain("2 типи зброї");
});

test("a rank PUBG did not answer about is unknown, not Unranked", async () => {
  await open({ unanswered: ["ranked"], season: normalOnly });

  expect(header().queryByText(en.pages.player.rank.unranked)).not.toBeInTheDocument();
  expect(header().queryByText(en.pages.player.rank.noData)).not.toBeInTheDocument();
  expect(header().getAllByText(texts.rank).length).toBeGreaterThan(0);
  expect(header().getByText(texts.rankHint)).toBeInTheDocument();
  expect(header().getByRole("img", { name: texts.rank })).toBeInTheDocument();
  expect(document.querySelector('.player-card--header img[src*="unranked"]')).toBeNull();
  // Where the ranked recap normally stands.
  expect(within(pane()).getByRole("heading", { name: "Season 44 so far" })).toBeInTheDocument();
  expect(within(pane()).getByText(texts.recap)).toBeInTheDocument();

  openTab("Season");
  expect(badge("Unranked matches")).toBe("60");
  expect(badge("Ranked matches")).toBe("—");
  expect(badge("Total matches")).toBe("—");
  expect(within(pane()).getByText(texts.ranked)).toBeInTheDocument();
  expect(within(pane()).queryByText("Normal + Ranked")).not.toBeInTheDocument();
  for (const tab of ["Modes", "Charts"]) {
    openTab(tab);
    expect(within(pane()).getByText(texts.ranked), tab).toBeInTheDocument();
  }
});

test("a player who is unranked is still called so", async () => {
  await open({ season: normalOnly });
  expect(header().getAllByText(en.pages.player.rank.unranked).length).toBeGreaterThan(0);
  openTab("Season");
  expect(badge("Ranked matches")).toBe("0");
  expect(badge("Total matches")).toBe("60");
});

test("normal matches PUBG did not answer about are not counted as zero", async () => {
  await open({
    unanswered: ["season"],
    season: seasonOf(S44, {
      stats: { matchesPlayed: stat(10), wins: stat(1) },
      breakdown: { normal: { matchesPlayed: stat(0) }, ranked: { matchesPlayed: stat(10) } },
    }),
  });
  expect(header().getByText("Gold 3")).toBeInTheDocument();
  openTab("Season");
  expect(badge("Unranked matches")).toBe("—");
  expect(badge("Ranked matches")).toBe("10");
  expect(badge("Total matches")).toBe("—");
  expect(within(pane()).getByText(texts.normal)).toBeInTheDocument();
  expect(within(pane()).queryByText("Normal + Ranked")).not.toBeInTheDocument();
});

test("a season that did not load says why and keeps the menu to leave it", async () => {
  const api = stubApi({
    rank: (body) => found(profileOf(body.gameId, body.seasonId === S43
      ? { unanswered: ["season", "ranked"], selectedSeasonId: S43, season: null }
      : {})),
  });
  await openProfile();
  fireEvent.click(screen.getByRole("button", { name: "Season 43 recap →" }));

  expect(await screen.findByRole("heading", { name: "Season 43 · final" })).toBeInTheDocument();
  expect(within(pane()).getByText(texts.recap)).toBeInTheDocument();
  expect(within(pane()).queryByText(en.pages.player.recap.noRanked)).not.toBeInTheDocument();
  openTab("Season");
  expect(within(pane()).getByRole("heading", { name: "Season #43" })).toBeInTheDocument();
  expect(within(pane()).getByText(texts.season)).toBeInTheDocument();
  expect(seasonMenu()).toHaveTextContent("Season #43");

  openTab("Overview");
  fireEvent.click(within(pane()).getByRole("button", { name: "← Season 44" }));
  expect(await screen.findByRole("heading", { name: "Season 44 so far" })).toBeInTheDocument();
  expect(api.to("rank")[2].body.seasonId).toBe(S44);
});

// PUBG has nothing for the oldest entries of the menu, so this is an answer.
test("a season without stats keeps the menu as well", async () => {
  await open({ selectedSeasonId: S43, season: null });
  openTab("Season");
  expect(within(pane()).getByText(en.pages.player.empty.season)).toBeInTheDocument();
  expect(seasonMenu()).toHaveTextContent("Season #43");
});

test("matches PUBG did not answer about are not called absent on any tab", async () => {
  const api = await open({ unanswered: ["matches"], matches: { summary: { total: 0 }, items: [] } });
  for (const tab of ["Matches", "Squad", "Maps"]) {
    openTab(tab);
    expect(within(pane()).getByText(texts.matches), tab).toBeInTheDocument();
  }
  openTab("Charts");
  expect(within(pane()).getAllByText(texts.matches)).toHaveLength(3);
  for (const claim of [en.pages.player.empty.matches, en.pages.squad.empty, en.pages.player.charts.emptyMaps, en.pages.player.charts.emptyPlacements]) {
    expect(screen.queryByText(claim), claim).not.toBeInTheDocument();
  }
  // An unknown list is no reason to look for the account elsewhere.
  await settle();
  expect(api.to("launcher")).toHaveLength(0);
});

test("a player without recent matches is still said to have none", async () => {
  await open({});
  openTab("Matches");
  expect(within(pane()).getByText(en.pages.player.empty.matches)).toBeInTheDocument();
  openTab("Maps");
  expect(within(pane()).getByText("maps of the player")).toBeInTheDocument();
});

test("matches that did not load are counted beside the ones that did", async () => {
  await open({ matches: { summary: { total: 2 }, items: [matchOf("m1"), matchOf("m2")], missing: 3 } });
  openTab("Matches");
  expect(within(pane()).getByText("Not all recent matches are here: PUBG did not answer about 3 of them.")).toBeInTheDocument();
  expect(within(pane()).getAllByRole("article")).toHaveLength(2);
});

test("when not one match loaded, the list is unknown rather than empty", async () => {
  await open({ matches: { summary: { total: 0 }, items: [], missing: 8 } });
  openTab("Matches");
  expect(within(pane()).getByText(texts.matches)).toBeInTheDocument();
});

test("nothing is said about missing matches when all of them are there", async () => {
  for (const missing of [undefined, 0]) {
    const api = stubApi({ rank: (body) => found(profileOf(body.gameId, { matches: { summary: { total: 1 }, items: [matchOf("m1")], missing } })) });
    const view = await openProfile("/player/steam/PlayerA?tab=matches");
    expect(screen.queryByText(/Not all recent matches/)).not.toBeInTheDocument();
    expect(api.calls.length).toBeGreaterThan(0);
    view.unmount();
  }
});

// Ranked missing from one look and back in the next read as "330 matches since
// you last looked".
test("an incomplete answer is not remembered as what the visitor saw", async () => {
  const full = () => found(profileOf("PlayerA"));
  const api = stubApi({ rank: full });
  const first = await openProfile();
  first.unmount();
  const seen = window.localStorage.getItem("profileSnapshots");
  expect(seen).toContain("70");

  api.answers.rank = () => found(profileOf("PlayerA", { unanswered: ["ranked"], season: normalOnly }));
  const second = await openProfile();
  await settle();
  expect(window.localStorage.getItem("profileSnapshots")).toBe(seen);
  second.unmount();

  api.answers.rank = full;
  await openProfile();
  await settle();
  expect(screen.queryByText(/Since you last looked/)).not.toBeInTheDocument();
});

test("a player whose rank is unknown waits for it before going into the visitor's list", async () => {
  const listed = () => Object.values(JSON.parse(window.localStorage.getItem("history") || "{}")).map(({ gameId, rankLabel }) => [gameId, rankLabel]);
  const unknown = () => found(profileOf("PlayerA", { unanswered: ["ranked"], season: normalOnly }));
  const api = stubApi({ rank: unknown });
  await openProfile();
  await settle();
  expect(listed()).toEqual([]);

  api.answers.rank = () => found(profileOf("PlayerA"));
  fireEvent.click(screen.getByRole("button", { name: /Update/ }));
  await waitFor(() => expect(listed()).toEqual([["PlayerA", "Gold 3"]]));

  api.answers.rank = unknown;
  fireEvent.click(await screen.findByRole("button", { name: /Update/ }));
  expect((await screen.findAllByText(texts.rank)).length).toBeGreaterThan(0);
  expect(listed()).toEqual([["PlayerA", "Gold 3"]]);
});

test("the reasons are given in Ukrainian too", async () => {
  setLanguage("ua");
  await open({ unanswered: ["ranked", "matches"], season: normalOnly });
  expect(header().getAllByText(ua.pages.player.unanswered.rank).length).toBeGreaterThan(0);
  openTab("Матчі");
  await waitFor(() => expect(within(pane()).getByText(ua.pages.player.unanswered.matches)).toBeInTheDocument());
});
