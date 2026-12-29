import { screen, within } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import { S44, browserStubs, found, openProfile, openTab, pane, profileOf, seasonOf, stat, stubApi } from "./PlayerPage.harness";

vi.mock("../component/Notification", () => ({ default: vi.fn() }));
vi.mock("./MapsTab", () => ({ default: () => null }));

const texts = en.pages.player.scope;

beforeEach(() => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage("en");
  window.localStorage.clear();
  browserStubs();
});

const normal = (value, displayValue) => ({ ...stat(value, displayValue), scope: "normal" });
const open = async (stats, path = "/player/steam/PlayerA?tab=season") => {
  stubApi({
    rank: (body) => found(profileOf(body.gameId, {
      season: seasonOf(S44, { stats: { matchesPlayed: stat(70), wins: stat(5), kd: stat(2.1), kills: stat(120), ...stats } }),
      modes: { squad: { stats: { matchesPlayed: stat(2062), kd: stat(2.79) } } },
    })),
  });
  await openProfile(path);
};
const tilesOf = (grid) => [...grid.querySelectorAll(".player-stat-tile")].map((tile) => tile.textContent);
const grids = () => [...pane().querySelectorAll(".player-stat-grid")];

test("numbers PUBG counts in normal matches only stand in a group that says so", async () => {
  await open({ timePlayed: normal(45121, "13h"), heals: normal(124, "124"), headshotRate: normal(25, "25%"), assists: stat(9) });

  const group = grids().at(-1);
  expect(tilesOf(group)).toEqual(["Hours13h", "Headshot Rate25%", "Heals124"]);
  // The denominator: those hours belong to 60 matches, not to 70.
  expect(within(pane()).getByRole("heading", { name: "Normal matches only: 60" })).toBeInTheDocument();
  expect(within(pane()).getByText(texts.normalHint)).toBeInTheDocument();

  const shared = grids().slice(0, -1).flatMap(tilesOf);
  expect(shared).toContain("Matches70");
  expect(shared).toContain("Assists9");
  expect(shared.filter((tile) => /Hours|Heals|Headshot/.test(tile))).toEqual([]);
});

test("the numbers themselves stay as they were", async () => {
  await open({ timePlayed: normal(45121, "13h"), heals: normal(124, "124") });
  const marked = grids().flatMap(tilesOf).sort();
  document.body.innerHTML = "";
  await open({ timePlayed: stat(45121, "13h"), heals: stat(124, "124") });
  expect(grids().flatMap(tilesOf).sort()).toEqual(marked);
});

test("a season where every number covers the same matches has no such group", async () => {
  await open({ timePlayed: stat(45121, "13h"), heals: stat(124, "124") });
  expect(within(pane()).queryByRole("heading", { name: /Normal matches only/ })).not.toBeInTheDocument();
  expect(grids()).toHaveLength(2);
});

test("lifetime numbers say which matches they count, beside the rank and on their card", async () => {
  await open({}, "/player/steam/PlayerA");
  const header = document.querySelector(".player-card--header");
  expect(within(header).getByText(texts.lifetime)).toBeInTheDocument();
  const card = within(pane()).getByRole("heading", { name: en.pages.player.cards.lifetimeOverview }).parentElement;
  expect(card).toHaveTextContent(texts.normalOnly);

  openTab("Modes");
  const modes = within(pane()).getByRole("heading", { name: "By Mode - Lifetime" }).parentElement;
  expect(modes).toHaveTextContent(texts.normalOnly);
});

test("the headshot bar names its matches when ranked ones are left out", async () => {
  await open({ headshotRate: normal(25, "25%") }, "/player/steam/PlayerA?tab=charts");
  expect(within(pane()).getByText("Headshot % (normal matches)")).toBeInTheDocument();
  expect(within(pane()).getByText("K/D")).toBeInTheDocument();
});

// "0.00 kills" reads as a very bad player; there is simply nothing to average.
test("without recent matches their averages are a dash, not a zero", async () => {
  const bar = (label) => within(pane()).getByText(label).parentElement.querySelector("strong").textContent;
  await open({}, "/player/steam/PlayerA?tab=charts");
  expect(bar(en.pages.player.charts.recentAvgKills)).toBe("—");
  expect(bar(en.pages.player.charts.recentAvgDamage)).toBe("—");
  document.body.innerHTML = "";

  stubApi({ rank: () => found(profileOf("PlayerA", { matches: { summary: { total: 2, avgKills: 0, avgDamage: 41.6 }, items: [] } })) });
  await openProfile("/player/steam/PlayerA?tab=charts");
  expect(bar(en.pages.player.charts.recentAvgKills)).toBe("0.00");
  expect(bar(en.pages.player.charts.recentAvgDamage)).toBe("42");
});

test("the labels are there in Ukrainian", async () => {
  setLanguage("ua");
  await open({ timePlayed: normal(45121, "13h") });
  expect(within(pane()).getByRole("heading", { name: "Лише звичайні матчі: 60" })).toBeInTheDocument();
  expect(screen.getByText(ua.pages.player.scope.lifetime)).toBeInTheDocument();
});
