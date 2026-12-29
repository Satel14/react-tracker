import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import {
  accountOf, browserStubs, comeBackAfter, extrasOf, found, gate, goTo, matchOf, openProfile, openTab, pane, profileOf, reply, settle, stubApi, weaponOf,
} from "./PlayerPage.harness";

vi.mock("../component/Notification", () => ({ default: vi.fn() }));
vi.mock("./MapsTab", () => ({ default: () => null }));

let clock;

beforeEach(() => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage("en");
  window.localStorage.clear();
  browserStubs();
  clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
});

afterEach(() => {
  clock.mockRestore();
});

const extras = (overrides) => reply({ status: 200, data: extrasOf(overrides) });
const refusal = () => reply({ status: 200, message: "Rate Limit Reached", code: "rate_limited" });
const pressUpdate = () => fireEvent.click(screen.getByRole("button", { name: /Update/ }));

test("weapons that failed to load say so and can be asked for again", async () => {
  for (const failure of [refusal, () => reply(null, 502), () => { throw new TypeError("Failed to fetch"); }]) {
    const api = stubApi({ extras: failure });
    const view = await openProfile();
    openTab("Weapons");
    expect(await within(pane()).findByText(en.pages.weapons.failed)).toBeInTheDocument();

    api.answers.extras = () => extras();
    fireEvent.click(within(pane()).getByRole("button", { name: en.pages.playerError.retry }));
    expect(await screen.findByText("M416")).toBeInTheDocument();
    expect(api.to("extras")).toHaveLength(2);
    view.unmount();
  }
});

test("a server that has restarted is told about the player before it is asked for the weapons", async () => {
  const known = new Set();
  const api = stubApi({
    rank: (body) => { known.add(body.gameId); return found(profileOf(body.gameId)); },
    extras: (body) => (known.has(body.gameId) ? extras() : reply({ status: 200, message: "Player not found", code: "not_found" })),
  });
  // The restart falls between the two requests of the first visit.
  const rank = api.answers.rank;
  api.answers.rank = (body) => { const answer = rank(body); known.clear(); return answer; };
  await openProfile("/player/steam/PlayerA?tab=weapons");
  await within(pane()).findByText(en.pages.weapons.failed);

  api.answers.rank = rank;
  fireEvent.click(within(pane()).getByRole("button", { name: en.pages.playerError.retry }));
  expect(await screen.findByText("M416")).toBeInTheDocument();
});

test("weapon pictures wait until they are scrolled to, and their place does not", async () => {
  stubApi({ extras: () => extras() });
  await openProfile("/player/steam/PlayerA?tab=weapons");
  const picture = await within(pane()).findByAltText("M416");
  expect(picture).toHaveAttribute("loading", "lazy");
  expect([picture.getAttribute("width"), picture.getAttribute("height")]).toEqual(["64", "32"]);
});

test("Update asks for the extras again after they failed", async () => {
  const api = stubApi({ extras: refusal });
  await openProfile();
  await settle();
  api.answers.extras = () => extras();
  pressUpdate();
  expect(await screen.findByText("[TAG]")).toBeInTheDocument();
  expect(api.to("extras")).toHaveLength(2);
});

test("one answer is asked for once, not again for its own arrival", async () => {
  const api = stubApi({ extras: () => extras() });
  await openProfile();
  await screen.findByText("[TAG]");
  await settle(20);
  expect(api.to("extras")).toHaveLength(1);
});

const withMatch = (name = "PlayerA") => found(profileOf(name, {
  matches: {
    summary: { total: 1 },
    items: [matchOf("m1", { teammates: [{ accountId: accountOf("Mate"), name: "Mate", kills: 1, damage: 90, placement: 3 }] })],
  },
}));
const party = [{ accountId: accountOf("Mate"), name: "Mate", sharedMatches: 40, theirMatches: 50, sharePct: 80, isParty: true }];

const everythingShown = () => {
  expect(screen.getByText("[TAG]")).toBeInTheDocument();
  expect(document.querySelector(".player-mastery-chip strong")).toHaveTextContent("Lv 123");
  openTab("Weapons");
  expect(within(pane()).getByText("M416")).toBeInTheDocument();
  openTab("Matches");
  expect(document.querySelector(".player-match-region")).toHaveTextContent("EU");
  expect(document.querySelector(".player-match-teammates__mate")).toHaveTextContent("Mate");
};

test("coming back to the page keeps clan, mastery, weapons, party and regions on screen", async () => {
  const api = stubApi({ rank: () => withMatch(), extras: () => extras({ party, matchRegions: { m1: "eu" } }) });
  await openProfile();
  await screen.findByText("[TAG]");
  everythingShown();

  const second = gate();
  api.answers.extras = () => second.promise;
  comeBackAfter(clock, 61_000);
  await waitFor(() => expect(api.to("extras")).toHaveLength(2));
  everythingShown();

  second.open(refusal());
  await settle();
  everythingShown();

  // A failure is not the end of it: the next return asks again.
  api.answers.extras = () => extras({ party, matchRegions: { m1: "eu" } });
  comeBackAfter(clock, 61_000);
  await waitFor(() => expect(api.to("extras")).toHaveLength(3));
  everythingShown();
});

test("a part PUBG did not answer keeps what the page already had", async () => {
  const api = stubApi({ rank: () => withMatch(), extras: () => extras({ party, matchRegions: { m1: "eu" } }) });
  await openProfile();
  await screen.findByText("[TAG]");
  api.answers.extras = () => extras({ status: "partial", clan: null, survivalMastery: null, weaponMastery: null, party: null, matchRegions: {} });
  pressUpdate();
  await waitFor(() => expect(api.to("extras")).toHaveLength(2));
  await settle();
  everythingShown();
});

test("weapons PUBG did not answer about are not called unavailable", async () => {
  stubApi({ extras: () => extras({ status: "partial", weaponMastery: null }) });
  await openProfile();
  openTab("Weapons");
  expect(await within(pane()).findByText(en.pages.weapons.failed)).toBeInTheDocument();
});

test("a clan the player has left is gone after an update", async () => {
  const api = stubApi({ extras: () => extras() });
  await openProfile();
  await screen.findByText("[TAG]");
  api.answers.extras = () => extras({ clan: null });
  pressUpdate();
  await waitFor(() => expect(api.to("extras")).toHaveLength(2));
  await waitFor(() => expect(screen.queryByText("[TAG]")).not.toBeInTheDocument());
});

// With the guard gone, B's header showed A's clan and "Perm ban" until B's own
// extras came in, and for good when those failed.
test("extras of the previous player that arrive late stay off the next one's page", async () => {
  const late = { PlayerA: gate(), PlayerB: gate() };
  stubApi({ extras: (body) => late[body.gameId].promise });
  await openProfile();
  goTo("PlayerB");
  await screen.findByText("PlayerB");

  late.PlayerA.open(extras({ clan: { tag: "AAA" }, banType: "PermanentBan", weaponMastery: [weaponOf("M24")] }));
  await settle();
  expect(screen.queryByText("[AAA]")).not.toBeInTheDocument();
  expect(screen.queryByText(en.pages.player.ban.permanent)).not.toBeInTheDocument();
  openTab("Weapons");
  expect(within(pane()).queryByText("M24")).not.toBeInTheDocument();

  late.PlayerB.open(extras({ clan: { tag: "BBB" }, weaponMastery: [weaponOf("AKM")] }));
  expect(await screen.findByText("[BBB]")).toBeInTheDocument();
  expect(within(pane()).getByText("AKM")).toBeInTheDocument();
});
