import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import {
  accountOf, address, browserStubs, found, goTo, matchOf, openProfile, openTab, pane, profileOf, settle, stubApi,
} from "./PlayerPage.harness";

vi.mock("../component/Notification", () => ({ default: vi.fn() }));
vi.mock("./MapsTab", () => ({ default: () => <p>maps of the player</p> }));

beforeEach(() => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage("en");
  window.localStorage.clear();
  browserStubs();
});

const withMatches = (body) => found(profileOf(body.gameId, {
  matches: { summary: { total: 2 }, items: [matchOf("m1"), matchOf("m2")] },
}));
const selected = () => screen.getByRole("tab", { selected: true }).textContent;

test("no request about a match leaves the page before a click", async () => {
  const api = stubApi({ rank: withMatches });
  await openProfile("/player/steam/PlayerA?tab=matches");
  for (const link of within(pane()).getAllByRole("link")) {
    fireEvent.touchStart(link);
    fireEvent.focus(link);
    fireEvent.mouseEnter(link);
    fireEvent.pointerDown(link);
  }
  await settle(250);
  expect(api.calls.filter((call) => call.path.startsWith("/match/"))).toEqual([]);
});

test("the open tab is in the address, and Back from a match returns to it", async () => {
  stubApi({ rank: withMatches });
  await openProfile();
  expect(selected()).toBe("Overview");
  expect(address()).toBe("/player/steam/PlayerA");

  openTab("Matches");
  expect(address()).toBe("/player/steam/PlayerA?tab=matches");
  fireEvent.click(within(pane()).getAllByRole("link", { name: en.pages.player.matches.lobby })[0]);
  expect(await screen.findByText("another page")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "go back" }));
  await screen.findByText("PlayerA");
  expect(selected()).toBe("Matches");
  expect(within(pane()).getAllByRole("link", { name: en.pages.replay.open })).toHaveLength(2);
});

// The browser puts the old position back before the data is here. A placeholder
// shorter than the page was would cut that position off.
test("Back finds a placeholder as tall as the page that was left", async () => {
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(3400);
  try {
    const api = stubApi({ rank: withMatches });
    await openProfile("/player/steam/PlayerA?tab=matches");
    const room = () => screen.getByRole("status").parentElement.style.height;
    fireEvent.click(within(pane()).getAllByRole("link", { name: en.pages.player.matches.lobby })[0]);
    await screen.findByText("another page");

    api.answers.rank = () => new Promise(() => {});
    fireEvent.click(screen.getByRole("button", { name: "go back" }));
    expect(room()).toBe("3400px");
    // Filled all the way down: a blank screen would look like a broken page.
    expect(document.querySelectorAll(".player-card").length).toBeGreaterThan(5);

    // Opened anew, the same player starts from the top.
    goTo("PlayerB");
    expect(room()).toBe("");
    expect(document.querySelectorAll(".player-card")).toHaveLength(2);
  } finally {
    height.mockRestore();
  }
});

// One profile opened from another: the page stays mounted, so nothing tells it
// that the first of them is leaving.
test("Back from a squad-mate's profile finds such a placeholder too", async () => {
  const shows = (page, name) => page.querySelector(".player-identity__name")?.textContent === name;
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function () {
    return shows(this, "PlayerA") ? 3400 : 900;
  });
  try {
    const mate = { accountId: accountOf("PlayerB"), name: "PlayerB", kills: 1, damage: 90, placement: 3 };
    const api = stubApi({
      rank: (body) => found(profileOf(body.gameId, { matches: { summary: { total: 1 }, items: [matchOf("m1", { teammates: [mate] })] } })),
    });
    await openProfile();
    openTab("Squad");
    fireEvent.click(within(pane()).getByRole("link", { name: "PlayerB" }));
    await screen.findByText("PlayerB", { selector: ".player-identity__name" });
    await settle();

    api.answers.rank = () => new Promise(() => {});
    fireEvent.click(screen.getByRole("button", { name: "go back" }));
    expect(address()).toBe("/player/steam/PlayerA?tab=squad");
    expect(screen.getByRole("status").parentElement.style.height).toBe("3400px");
  } finally {
    height.mockRestore();
  }
});

test("switching tabs leaves no trail for the Back button", async () => {
  stubApi({ rank: withMatches });
  await openProfile("/player/steam/PlayerB");
  goTo("PlayerA");
  await screen.findByText("PlayerA");
  for (const name of ["Matches", "Weapons", "Season", "Overview"]) openTab(name);
  expect(address()).toBe("/player/steam/PlayerA");

  fireEvent.click(screen.getByRole("button", { name: "go back" }));
  expect(await screen.findByText("PlayerB")).toBeInTheDocument();
});

test("every tab can be opened by its address, and an unknown one opens the overview", async () => {
  const tabs = {
    overview: "Overview", season: "Season", modes: "Modes", charts: "Charts", matches: "Matches",
    maps: "Maps", weapons: "Weapons", squad: "Squad", reports: "Twitch Reports", nonsense: "Overview", "": "Overview",
  };
  for (const [tab, name] of Object.entries(tabs)) {
    stubApi({ rank: withMatches });
    const view = await openProfile(`/player/steam/PlayerA?tab=${tab}`);
    expect(selected(), tab).toBe(name);
    view.unmount();
  }
});

test("other words in the address survive a change of tab", async () => {
  stubApi({ rank: withMatches });
  await openProfile("/player/steam/PlayerA?utm_source=reddit&tab=season");
  openTab("Weapons");
  expect(address()).toBe("/player/steam/PlayerA?utm_source=reddit&tab=weapons");
  openTab("Overview");
  expect(address()).toBe("/player/steam/PlayerA?utm_source=reddit");
});

test("the next player starts from the overview", async () => {
  const api = stubApi({ rank: withMatches });
  await openProfile("/player/steam/PlayerA?tab=reports");
  await waitFor(() => expect(api.to("reports")).toHaveLength(1));
  goTo("PlayerB");
  await screen.findByText("PlayerB");
  await settle();
  expect(selected()).toBe("Overview");
  expect(api.to("reports")).toHaveLength(1);
});

test("a change of tab asks the server for nothing about the player", async () => {
  const api = stubApi({ rank: withMatches });
  await openProfile();
  await settle();
  const before = api.calls.length;
  for (const name of ["Season", "Matches", "Weapons", "Squad"]) openTab(name);
  await settle();
  expect(api.calls).toHaveLength(before);
});
