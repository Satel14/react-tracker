import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import { clearFavorites, getFavorites, toggleFavorite } from "../cookie/store";
import { S43, S44, browserStubs, extrasOf, found, openProfile, openTab, profileOf, reply, seasonOf, settle, stubApi } from "./PlayerPage.harness";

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

test("a past season keeps its name when PUBG did not send the list of seasons", async () => {
  stubApi({ rank: () => found(past({ season: null, seasons: [], currentSeasonId: null, unanswered: ["season", "ranked"] })) });
  await openProfile();
  expect(rankBlock()).toContain("Season #43");
  expect(screen.queryByText(en.pages.player.seasons.current)).not.toBeInTheDocument();
});

test("the rank of the season being played needs no name", async () => {
  stubApi();
  await openProfile();
  expect(header().queryByText(/Season #/)).not.toBeInTheDocument();
  expect(chips()).toEqual(["STEAM", "Gold 3"]);
});

// The click goes by what is stored, so a heart that shows something else does the
// opposite of what it says: "Add Favorite" removed the player.
describe("the heart follows what another tab does", () => {
  const { addFavorite: add, removeFavorite: remove } = en.other.words;
  const heart = (name) => screen.findByRole("button", { name: new RegExp(name) });
  const storageEvent = (key) => act(() => { window.dispatchEvent(new StorageEvent("storage", { key })); });
  const inAnotherTab = async (change, key = "favorites") => {
    // Another tab changes the storage without telling this window anything but
    // the browser's own event.
    const silence = vi.spyOn(window, "dispatchEvent").mockImplementation(() => true);
    await change();
    silence.mockRestore();
    await storageEvent(key);
  };

  test("added there, it is removed here with one click, and the other way round", async () => {
    stubApi();
    await openProfile();
    fireEvent.click(await heart(add));
    await heart(remove);
    const saved = Object.values(await getFavorites())[0];

    await inAnotherTab(() => toggleFavorite(saved));
    expect(await heart(add)).toBeInTheDocument();
    await inAnotherTab(() => toggleFavorite(saved));
    expect(await heart(remove)).toBeInTheDocument();

    fireEvent.click(await heart(remove));
    await waitFor(async () => expect(Object.keys(await getFavorites())).toHaveLength(0));
  });

  test("a storage wiped as a whole counts as a change too", async () => {
    stubApi();
    await openProfile();
    fireEvent.click(await heart(add));
    await heart(remove);
    // localStorage.clear() elsewhere arrives without a key.
    await inAnotherTab(clearFavorites, null);
    expect(await heart(add)).toBeInTheDocument();
  });
});

// Both arrive after the profile. Without their room the tabs below jumped 100 px
// away from the finger that reached for them.
describe("what arrives late has its room from the start", () => {
  const room = () => document.querySelector(".player-rank-standing__space");
  const chipRoom = () => document.querySelector(".player-mastery-chip--space");

  test("the standing among ranked players", async () => {
    const census = { seasonId: S44, shard: "steam", accounts: 9000, days: 7, rpPercentiles: Array.from({ length: 101 }, (_, i) => 4000 - i * 30) };
    stubApi({ distribution: () => reply({ status: 200, data: census }) });
    await openProfile();
    expect(room()).toHaveTextContent(en.pages.player.percentile.lobbyLink);
    // For the eye only: nobody should hear a number that is not theirs.
    expect(room()).toHaveAttribute("aria-hidden", "true");
    expect(await screen.findByRole("link", { name: /Better than \d+ out of 100/ })).toBeInTheDocument();
    // The line lies over its room, so the room stays.
    expect(room()).not.toBeNull();
  });

  test("the placeholder keeps it as well, or the profile would push the tabs down", async () => {
    stubApi({ rank: () => new Promise(() => {}) });
    const view = await openProfile("/player/steam/PlayerA", { wait: false });
    const placeholder = screen.getByRole("status");
    expect(placeholder).toContainElement(room());
    expect(placeholder).toContainElement(chipRoom());
    expect(placeholder).toHaveTextContent(en.pages.player.scope.lifetime);
    view.unmount();

    await openProfile("/player/kakao/PlayerA", { wait: false });
    expect(room()).toBeNull();
  });

  test("no room is kept where no standing can come", async () => {
    const cases = [
      ["/player/kakao/PlayerA", profileOf("PlayerA", { platformInfo: { platformSlug: "kakao", platformUserId: "account.x", platformUserHandle: "PlayerA" } })],
      ["/player/steam/PlayerA", profileOf("PlayerA", { season: seasonOf(S44, { rankedInfo: null }) })],
      ["/player/steam/PlayerA", past()],
    ];
    for (const [path, profile] of cases) {
      stubApi({ rank: () => found(profile) });
      const view = await openProfile(path);
      expect(room(), path).toBeNull();
      view.unmount();
    }
  });

  test("the mastery chip", async () => {
    const api = stubApi({ extras: () => new Promise(() => {}) });
    const view = await openProfile();
    expect(chipRoom()).not.toBeNull();
    view.unmount();

    api.answers.extras = () => reply({ status: 200, data: extrasOf() });
    await openProfile();
    await screen.findByText("Tier 5 - Lv 123");
    expect(chipRoom()).toBeNull();
  });

  test("a mastery that never comes leaves the room, so nothing moves back either", async () => {
    stubApi({ extras: () => reply({ status: 200, message: "Rate Limit Reached" }) });
    await openProfile();
    await settle();
    expect(chipRoom()).not.toBeNull();
  });
});

test("a past season is named when its rank did not load, and in Ukrainian", async () => {
  setLanguage("ua");
  stubApi({ rank: () => found(past({ season: null, unanswered: ["season", "ranked"] })) });
  await openProfile();
  expect(rankBlock()).toContain("Сезон #43");
  expect(chips().slice(1, 3)).toEqual(["Сезон #43", ua.pages.player.unanswered.rank]);
  expect(screen.queryByText(ua.pages.player.rank.unranked)).not.toBeInTheDocument();
});
