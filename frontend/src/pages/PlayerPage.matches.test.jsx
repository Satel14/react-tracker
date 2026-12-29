import React from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { setTranslations, setDefaultLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import PlayerPage from "./PlayerPage";

const getPlayerData = vi.fn();
const getPlayerReports = vi.fn();
const getPlayerExtras = vi.fn();
const getMatchReplay = vi.fn();

vi.mock("../api/player", () => ({
  getPlayerData: (...args) => getPlayerData(...args),
  getPlayerReports: (...args) => getPlayerReports(...args),
  getPlayerExtras: (...args) => getPlayerExtras(...args),
  getMatchReplay: (...args) => getMatchReplay(...args),
}));

vi.mock("../cookie/store", () => ({
  FAVORITES_UPDATED_EVENT: "favorites:updated",
  addHistory: () => {},
  isFavorite: () => Promise.resolve(false),
  toggleFavorite: () => Promise.resolve({ favorited: false }),
  refreshFavorite: () => {},
}));

vi.mock("./MapsTab", () => ({ default: () => <div data-testid="maps-tab" /> }));
vi.mock("../component/Notification", () => ({ default: () => {} }));

setTranslations({ en, ua });
setDefaultLanguage("en");

beforeEach(() => {
  getPlayerData.mockReset();
  getPlayerReports.mockReset();
  getPlayerExtras.mockReset();
  getMatchReplay.mockReset();
  getPlayerReports.mockResolvedValue({ data: { summary: {}, encounters: [] } });
  getPlayerExtras.mockResolvedValue({ data: null });
  getMatchReplay.mockResolvedValue({ data: {} });
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
  window.ResizeObserver = window.ResizeObserver || class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const matchItem = (overrides = {}) => ({
  id: "m-1",
  createdAt: "2026-08-27T19:46:15Z",
  mapName: "Erangel",
  gameMode: "squad-fpp",
  gameModeLabel: "Squad FPP",
  matchType: "competitive",
  placement: 3,
  isWin: false,
  kills: 5,
  damage: 612,
  assists: 2,
  dbnos: 3,
  survivalTimeLabel: "28:10",
  longestKill: 143,
  teammates: [],
  ...overrides,
});

const payload = (items, summary = {}) => ({
  data: {
    data: {
      platformInfo: { platformSlug: "steam", platformUserId: "account.PlayerA", platformUserHandle: "PlayerA" },
      segments: [{ stats: { kd: { displayValue: "1.00" } } }],
      seasons: [],
      matches: { items, summary: { total: items.length, ...summary } },
      // What the rank endpoint really sends: the profile block is deferred, and
      // mergeProfileExtras only folds the extras call in when it says so.
      profile: { status: "deferred" },
    },
  },
});

const renderMatchesCard = async (items, summary) => {
  getPlayerData.mockResolvedValue(payload(items, summary));
  render(
    <MemoryRouter initialEntries={["/player/steam/PlayerA"]}>
      <Routes>
        <Route path="/player/:platform/:gameId" element={<PlayerPage />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByText("PlayerA");
  fireEvent.click(screen.getByRole("tab", { name: "Matches" }));
  return screen.getByText("Recent Matches").closest("section");
};

const rowsOf = (card) => card.querySelectorAll(".player-match-item");

const partyOf = (row) => row.querySelector(".player-match-teammates");

const mate = (overrides = {}) => ({
  accountId: "account.mateA",
  name: "MateA",
  kills: 3,
  damage: 480,
  placement: 3,
  ...overrides,
});

const hoverHint = async (row) => {
  fireEvent.mouseEnter(within(row).getByLabelText(en.pages.player.matches.rpHint));
  return screen.findByRole("tooltip");
};

test("marks only competitive rows as Ranked and gives only them an RP cell", async () => {
  const card = await renderMatchesCard([
    matchItem({ id: "ranked" }),
    matchItem({ id: "normal", matchType: "official" }),
  ]);
  const rows = rowsOf(card);

  expect(rows).toHaveLength(2);
  expect(within(rows[0]).getByText(en.pages.player.matches.ranked)).toBeInTheDocument();
  expect(within(rows[1]).queryByText(en.pages.player.matches.ranked)).not.toBeInTheDocument();
  expect(card.querySelectorAll(".player-rp-delta")).toHaveLength(1);
  expect(rows[0].querySelector(".player-match-stats")).toHaveClass("player-match-stats--ranked");
  expect(rows[1].querySelector(".player-match-stats")).not.toHaveClass("player-match-stats--ranked");
});

test("shows a dash with the default explanation when no RP delta is known", async () => {
  const card = await renderMatchesCard([matchItem()]);
  const row = rowsOf(card)[0];

  expect(within(row).getByText("—")).toBeInTheDocument();
  const hint = within(row).getByLabelText(en.pages.player.matches.rpHint);
  expect(hint).toHaveAttribute("tabindex", "0");
  const tooltip = await hoverHint(row);
  expect(tooltip).toHaveTextContent(en.pages.player.matches.rpTooltipDefault);
});

test("opens the RP hint tooltip on keyboard focus, not just hover", async () => {
  const card = await renderMatchesCard([matchItem()]);
  const row = rowsOf(card)[0];
  const hint = within(row).getByLabelText(en.pages.player.matches.rpHint);

  fireEvent.focus(hint);
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip).toHaveTextContent(en.pages.player.matches.rpTooltipDefault);
});

test("renders an exact gain in the up colour and a loss in the down colour", async () => {
  const card = await renderMatchesCard([
    matchItem({ id: "gain", rpDelta: { kind: "exact", value: 23 } }),
    matchItem({ id: "loss", rpDelta: { kind: "exact", value: -15 } }),
  ]);
  const rows = rowsOf(card);

  const gain = within(rows[0]).getByText("+23 RP");
  expect(gain.closest(".player-rp-delta")).toHaveClass("player-rp-delta--up");
  const loss = within(rows[1]).getByText("-15 RP");
  expect(loss.closest(".player-rp-delta")).toHaveClass("player-rp-delta--down");
  expect(card.querySelector(".player-rp-summary")).toBeNull();
});

// A finger that starts a scroll on the link, the Tab key or a resting mouse is
// no click.
test("asks for no replay before the link is clicked", async () => {
  const card = await renderMatchesCard([matchItem({ id: "m-1" }), matchItem({ id: "m-2" })]);

  for (const link of within(card).getAllByRole("link", { name: new RegExp(`${en.pages.replay.open}|${en.pages.player.matches.lobby}`) })) {
    fireEvent.touchStart(link);
    fireEvent.focus(link);
    fireEvent.mouseEnter(link);
    fireEvent.pointerDown(link);
  }
  await new Promise((resolve) => setTimeout(resolve, 250));

  expect(getMatchReplay).not.toHaveBeenCalled();
});

test("states a grouped gain in words, and keeps the rows themselves at a dash", async () => {
  const since = Date.parse("2026-08-26T18:00:00Z");
  const group = { kind: "group", value: 37, matches: 3 };
  const card = await renderMatchesCard(
    [matchItem({ id: "a", rpDelta: group }), matchItem({ id: "b", rpDelta: group }), matchItem({ id: "c", rpDelta: group })],
    { rankPoints: { ...group, since } }
  );

  expect(card.querySelector(".player-rp-summary")).toHaveTextContent(
    "Gained 37 RP over these 3 ranked matches"
  );
  expect(within(card).getAllByText("—")).toHaveLength(3);

  const tooltip = await hoverHint(rowsOf(card)[0]);
  expect(tooltip).toHaveTextContent("Part of +37 RP across 3 ranked matches.");
});

test("says lost, not minus, when the session went down", async () => {
  const group = { kind: "group", value: -182, matches: 8 };
  const card = await renderMatchesCard(
    Array.from({ length: 8 }, (_, i) => matchItem({ id: `m${i}`, rpDelta: group })),
    { rankPoints: { ...group, since: Date.parse("2026-09-01T13:52:46Z") } }
  );

  const line = card.querySelector(".player-rp-summary");
  expect(line).toHaveTextContent("Lost 182 RP over these 8 ranked matches");
  expect(line.textContent).not.toContain("-182");
});

test("names the full denominator when the card shows only part of the group", async () => {
  // PUBG counted 12 ranked matches in the window; the card only ever lists 8.
  const group = { kind: "group", value: -60, matches: 12 };
  const card = await renderMatchesCard(
    Array.from({ length: 8 }, (_, i) => matchItem({ id: `m${i}`, rpDelta: group })),
    { rankPoints: { ...group, since: Date.parse("2026-09-01T13:52:46Z") } }
  );

  expect(card.querySelector(".player-rp-summary")).toHaveTextContent(
    "Lost 60 RP over 12 ranked matches, 8 of them shown here"
  );
});

test("does not call matches \"these\" when no row belongs to the change, and speaks of one match as one", async () => {
  const since = Date.parse("2026-09-01T13:52:46Z");
  const said = async (items, matches, value = 31) => {
    const card = await renderMatchesCard(items, { rankPoints: { kind: "group", value, matches, since } });
    const text = card.querySelector(".player-rp-summary").textContent;
    document.body.innerHTML = "";
    return text;
  };
  const older = matchItem({ id: "old", rpDelta: { kind: "noBaseline" } });
  expect(await said([older], 1)).toMatch(/^Gained 31 RP since Sep 1.*\. Ranked matches in that time: 1\.$/);
  expect(await said([older], 2, -12)).toMatch(/^Lost 12 RP since Sep 1.*\. Ranked matches in that time: 2\.$/);
  expect(await said([matchItem({ id: "a", rpDelta: { kind: "group", value: 31, matches: 1 } })], 1)).toBe("Gained 31 RP over this ranked match");
});

test("a session that ended level says so rather than showing a zero", async () => {
  const group = { kind: "group", value: 0, matches: 2 };
  const card = await renderMatchesCard(
    [matchItem({ id: "a", rpDelta: group }), matchItem({ id: "b", rpDelta: group })],
    { rankPoints: { ...group, since: Date.parse("2026-09-01T13:52:46Z") } }
  );

  expect(card.querySelector(".player-rp-summary")).toHaveTextContent(
    "No RP change over these 2 ranked matches"
  );
});

test("explains RP lost to inactivity as decay, and puts it on no row", async () => {
  const card = await renderMatchesCard([matchItem({ id: "n", matchType: "official" })], {
    rankPoints: { kind: "adjustment", value: -100, matches: 0, since: Date.parse("2026-08-20T18:00:00Z"), decay: true },
  });
  const line = card.querySelector(".player-rp-summary");
  expect(line).toHaveTextContent("Lost 100 RP without playing a ranked match");
  expect(line).toHaveTextContent("rank decay");
  expect(card.querySelectorAll(".player-rp-delta")).toHaveLength(0);
});

// Decay starts at Diamond, after a week without ranked. A Gold player's loss is
// a match PUBG has not counted yet, or one that was left early.
test("does not call it decay when the rule for decay does not apply", async () => {
  const since = Date.parse("2026-08-20T18:00:00Z");
  const said = async (value) => {
    const card = await renderMatchesCard([matchItem()], { rankPoints: { kind: "adjustment", value, matches: 0, since } });
    const text = card.querySelector(".player-rp-summary").textContent;
    document.body.innerHTML = "";
    return text;
  };
  const day = new Date(since).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  expect(await said(-44)).toBe(`Lost 44 RP since ${day}. PUBG counted no ranked match in that time.`);
  expect(await said(44)).toBe(`Gained 44 RP since ${day}. PUBG counted no ranked match in that time.`);
});

test("carries no summary line when every ranked row already shows its own number", async () => {
  const card = await renderMatchesCard([matchItem({ id: "e", rpDelta: { kind: "exact", value: 23 } })]);
  expect(card.querySelector(".player-rp-summary")).toBeNull();
});

// PUBG records the in-game squad, fill included, and nothing about who queued
// together. The party is therefore inferred: a squad-mate who was with the
// player in more than one of the listed matches queued with them; a one-off is
// fill. Verified against live data on 2026-09-01 -- the match record's roster,
// its telemetry and the official docs all carry no party marker.
const mateB = () => mate({ accountId: "account.mateB", name: "MateB", kills: 1, damage: 210 });

test("names the party of a match: the squad-mates who recur across the listed matches", async () => {
  const card = await renderMatchesCard([
    matchItem({ id: "m-1", teammates: [mate(), mateB()] }),
    matchItem({ id: "m-2", teammates: [mate(), mateB()] }),
  ]);
  const party = partyOf(rowsOf(card)[0]);

  expect(within(party).getByText(en.pages.player.matches.party)).toBeInTheDocument();
  expect(within(party).getByRole("link", { name: "MateA" })).toHaveAttribute("href", "/player/steam/MateA");
  expect(within(party).getByRole("link", { name: "MateB" })).toHaveAttribute("href", "/player/steam/MateB");
});

test("leaves a one-off squad-mate out of the party, because a fill is not a party", async () => {
  const fill = mate({ accountId: "account.fill", name: "Bozzidar", kills: 4, damage: 390 });
  const card = await renderMatchesCard([
    matchItem({ id: "m-1", teammates: [mate(), mateB(), fill] }),
    matchItem({ id: "m-2", teammates: [mate(), mateB()] }),
  ]);
  const rows = rowsOf(card);

  const party = partyOf(rows[0]);
  expect(within(party).getByRole("link", { name: "MateA" })).toBeInTheDocument();
  expect(within(party).getByRole("link", { name: "MateB" })).toBeInTheDocument();
  expect(within(card).queryByText("Bozzidar")).toBeNull();
});

const partyNames = (party) =>
  party ? [...party.querySelectorAll(".player-match-teammates__mate")].map((el) => el.textContent) : null;

test("decides the party over the whole list but shows each row only the party mates who were in that match", async () => {
  // MateA: 3 of 4; MateB: two non-adjacent matches; MateC: once. A row whose
  // whole roster is fill gets no strip even though a party exists elsewhere.
  const c = mate({ accountId: "account.mateC", name: "MateC" });
  const card = await renderMatchesCard([
    matchItem({ id: "m-1", teammates: [mate(), mateB()] }),
    matchItem({ id: "m-2", teammates: [c] }),
    matchItem({ id: "m-3", teammates: [mate(), mateB()] }),
    matchItem({ id: "m-4", teammates: [mate()] }),
  ]);
  const rows = rowsOf(card);

  expect(rows.length).toBe(4);
  expect(partyNames(partyOf(rows[0]))).toEqual(["MateA", "MateB"]);
  expect(partyOf(rows[1])).toBeNull();
  expect(partyNames(partyOf(rows[2]))).toEqual(["MateA", "MateB"]);
  expect(partyNames(partyOf(rows[3]))).toEqual(["MateA"]);
  expect(within(card).queryByText("MateC")).toBeNull();
});

test("shows no party strip when every squad-mate is a one-off", async () => {
  const card = await renderMatchesCard([
    matchItem({ id: "m-1", teammates: [mate(), mateB()] }),
    matchItem({ id: "m-2", teammates: [mate({ accountId: "account.x", name: "X" })] }),
  ]);

  expect(partyOf(rowsOf(card)[0])).toBeNull();
  expect(partyOf(rowsOf(card)[1])).toBeNull();
});

test("never counts a bot as party, even when the same bot id recurs", async () => {
  const bot = mate({ accountId: "ai.1234", name: "BotBuddy", kills: 0, damage: 0 });
  const card = await renderMatchesCard([
    matchItem({ id: "m-1", teammates: [mate(), bot] }),
    matchItem({ id: "m-2", teammates: [mate(), bot] }),
  ]);
  const party = partyOf(rowsOf(card)[0]);

  expect(within(party).getByRole("link", { name: "MateA" })).toBeInTheDocument();
  expect(within(party).queryByText("BotBuddy")).toBeNull();
});

test("leaves a party mate PUBG never named as plain text because it has no profile to open", async () => {
  const ghost = mate({ accountId: "account.ghost", name: "Unknown" });
  const card = await renderMatchesCard([
    matchItem({ id: "m-1", teammates: [ghost] }),
    matchItem({ id: "m-2", teammates: [ghost] }),
  ]);
  const party = partyOf(rowsOf(card)[0]);

  expect(within(party).getByText("Unknown")).toBeInTheDocument();
  expect(within(party).queryByRole("link")).toBeNull();
  // Marked as well as unlinked: .profile-link inherits its colour and drops its
  // underline by design, so without a hook of its own an unlinked name reads
  // exactly like one that does open a profile.
  expect(within(party).getByText("Unknown").closest(".player-match-teammates__mate"))
    .toHaveClass("player-match-teammates__mate--plain");
});

test("carries each party mate's kills and damage on hover", async () => {
  const card = await renderMatchesCard([
    matchItem({ id: "m-1", teammates: [mate()] }),
    matchItem({ id: "m-2", teammates: [mate({ kills: 9, damage: 1020 })] }),
  ]);

  const rows = rowsOf(card);
  expect(within(partyOf(rows[0])).getByRole("link", { name: "MateA" })).toHaveAttribute(
    "title",
    "MateA: 3 kills, 480 damage"
  );
  expect(within(partyOf(rows[1])).getByRole("link", { name: "MateA" })).toHaveAttribute(
    "title",
    "MateA: 9 kills, 1020 damage"
  );
});

test("puts the kill rank under the kill count, not in a column of its own", async () => {
  // The stats row's column count is hard-wired in the base rule and in three
  // media queries, so the rank rides inside the cell it belongs to.
  const card = await renderMatchesCard([
    matchItem({ id: "m-1", kills: 3, killPlace: 4, lobbySize: 63 }),
    matchItem({ id: "m-2", kills: 0, killPlace: null, lobbySize: 63 }),
    matchItem({ id: "m-3", kills: 2, killPlace: 7, lobbySize: null }),
    matchItem({ id: "m-4", matchType: "normal-squad", kills: 1, killPlace: 9, lobbySize: 61 }),
  ]);

  const rows = [...rowsOf(card)];
  const rankOf = (row) => row.querySelector(".player-match-stats__rank")?.textContent ?? null;
  const cellsOf = (row) => row.querySelectorAll(".player-match-stats > div").length;
  expect(rows.map(rankOf)).toEqual(["#4 / 63", null, "#7", "#9 / 61"]);
  // The grid is untouched: six cells, and seven on a ranked match because of the
  // RP cell that was already there.
  expect(rows.map(cellsOf)).toEqual([7, 7, 7, 6]);
});

test("names the server a match ran on when the region is known", async () => {
  // The region is nowhere in the match record: it comes back with the deferred
  // extras, keyed by match id, so the card has to look it up.
  getPlayerExtras.mockResolvedValue({ data: { status: "ok", matchRegions: { "m-1": "eu", "m-2": "as" } } });
  const card = await renderMatchesCard([
    matchItem({ id: "m-1" }),
    matchItem({ id: "m-2" }),
    matchItem({ id: "m-3" }),
  ]);

  const chips = [...rowsOf(card)].map((row) => row.querySelector(".player-match-region")?.textContent ?? null);
  expect(chips).toEqual(["EU", "AS", null]);
  expect([...rowsOf(card)][0].querySelector(".player-match-region"))
    .toHaveAttribute("title", `${en.pages.match.serverLabel}: EU`);
});

test("explains on hover and on keyboard focus how the party is told apart from fill", async () => {
  const card = await renderMatchesCard([
    matchItem({ id: "m-1", teammates: [mate()] }),
    matchItem({ id: "m-2", teammates: [mate()] }),
  ]);
  const texts = en.pages.player.matches;
  // Pinned as strings first: a missing key would make t() echo the key path and
  // the matchers below would happily accept it.
  expect(texts.partyHintLabel).toEqual(expect.any(String));
  expect(texts.partyHintFallback).toEqual(expect.any(String));

  const hint = within(partyOf(rowsOf(card)[0])).getByLabelText(texts.partyHintLabel);
  expect(hint).toHaveAttribute("tabindex", "0");
  fireEvent.focus(hint);
  const tooltip = await screen.findByRole("tooltip");
  // This suite's extras mock answers with nothing, so no history measurement is
  // in and the fallback rule is the one deciding the party here. The measured
  // wording is covered by PlayerPage.party.test.jsx.
  expect(tooltip).toHaveTextContent(texts.partyHintFallback);
});

test("shows no party strip at all for a solo match", async () => {
  const card = await renderMatchesCard([matchItem({ teammates: [] })]);

  expect(partyOf(rowsOf(card)[0])).toBeNull();
});

test("offers a lobby link onto the scoreboard tab beside an unchanged replay link", async () => {
  const card = await renderMatchesCard([matchItem()]);
  const row = rowsOf(card)[0];

  expect(within(row).getByRole("link", { name: en.pages.player.matches.lobby })).toHaveAttribute(
    "href",
    "/match/steam/m-1/replay?accountId=account.PlayerA&playerName=PlayerA&tab=scoreboard"
  );
  expect(within(row).getByRole("link", { name: en.pages.replay.open })).toHaveAttribute(
    "href",
    "/match/steam/m-1/replay?accountId=account.PlayerA&playerName=PlayerA"
  );
});

// An arena has no map here, and its replay is an empty square. The table of the
// lobby needs no map.
test("offers a replay only on a map it can be drawn on", async () => {
  const card = await renderMatchesCard([
    matchItem({ id: "known", rawMapName: "Baltic_Main" }),
    matchItem({ id: "arena", rawMapName: "Italy_TDM_Main", mapName: "Italy_TDM" }),
    matchItem({ id: "unnamed", rawMapName: null }),
  ]);
  const links = [...rowsOf(card)].map((row) => within(row).getAllByRole("link").map((link) => link.textContent));
  expect(links).toEqual([
    [en.pages.player.matches.lobby, en.pages.replay.open],
    [en.pages.player.matches.lobby],
    [en.pages.player.matches.lobby, en.pages.replay.open],
  ]);
});

test("explains noBaseline, pending and unattributed rows on hover", async () => {
  const card = await renderMatchesCard([
    matchItem({ id: "nb", rpDelta: { kind: "noBaseline" } }),
    matchItem({ id: "pd", rpDelta: { kind: "pending" } }),
    matchItem({ id: "un", rpDelta: { kind: "unattributed" } }),
  ]);
  const rows = rowsOf(card);
  const texts = en.pages.player.matches;

  const hoverLast = async (row) => {
    fireEvent.mouseEnter(within(row).getByLabelText(texts.rpHint));
    const tooltips = await screen.findAllByRole("tooltip");
    return tooltips[tooltips.length - 1];
  };

  expect(await hoverLast(rows[0])).toHaveTextContent(texts.rpTooltipNoBaseline);
  fireEvent.mouseLeave(within(rows[0]).getByLabelText(texts.rpHint));
  expect(await hoverLast(rows[1])).toHaveTextContent(texts.rpTooltipPending);
  fireEvent.mouseLeave(within(rows[1]).getByLabelText(texts.rpHint));
  expect(await hoverLast(rows[2])).toHaveTextContent(texts.rpTooltipUnattributed);
});
