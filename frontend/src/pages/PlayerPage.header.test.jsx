import { screen, within } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import { S43, browserStubs, found, openProfile, openTab, profileOf, seasonOf, stubApi } from "./PlayerPage.harness";

vi.mock("../component/Notification", () => ({ default: vi.fn() }));
vi.mock("./MapsTab", () => ({ default: () => null }));

beforeEach(() => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage("en");
  window.localStorage.clear();
  browserStubs();
});

const header = () => within(document.querySelector(".player-card--header"));
const rankBlock = () => document.querySelector(".player-hero-rank").textContent;
const chips = () => [...document.querySelectorAll(".player-identity__badges span")].map((chip) => chip.textContent);

const past = (overrides = {}) => profileOf("PlayerA", {
  selectedSeasonId: S43,
  season: seasonOf(S43, { rankedInfo: { tier: "gold", label: "Gold 2", currentRankPoint: 1987 } }),
  ...overrides,
});

test("a past season is named beside its rank, on every tab", async () => {
  stubApi({ rank: () => found(past()) });
  await openProfile();
  for (const tab of ["Overview", "Matches", "Weapons"]) {
    openTab(tab);
    expect(rankBlock(), tab).toContain("Season #43");
    expect(chips().slice(1, 3), tab).toEqual(["Season #43", "Gold 2"]);
  }
});

test("the rank of the season being played needs no name", async () => {
  stubApi();
  await openProfile();
  expect(header().queryByText(/Season #/)).not.toBeInTheDocument();
  expect(chips()).toEqual(["STEAM", "Gold 3"]);
});

test("a past season is named when its rank did not load, and in Ukrainian", async () => {
  setLanguage("ua");
  stubApi({ rank: () => found(past({ season: null, unanswered: ["season", "ranked"] })) });
  await openProfile();
  expect(rankBlock()).toContain("Сезон #43");
  expect(chips().slice(1, 3)).toEqual(["Сезон #43", ua.pages.player.unanswered.rank]);
  expect(screen.queryByText(ua.pages.player.rank.unranked)).not.toBeInTheDocument();
});
