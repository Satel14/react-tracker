import React from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import openNotification from "../component/Notification";
import {
  S43, S44, browserStubs, comeBackAfter, found, gate, goTo, matchOf, openProfile, openTab, pane, profileOf, reply, seasonOf, settle, stat, stubApi,
} from "./PlayerPage.harness";

vi.mock("../component/Notification", () => ({ default: vi.fn() }));
vi.mock("./MapsTab", () => ({ default: () => null }));

const texts = en.pages.playerError;
const T0 = 1_800_000_000_000;
let clock;

beforeEach(() => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage("en");
  window.localStorage.clear();
  openNotification.mockReset();
  browserStubs();
  clock = vi.spyOn(Date, "now").mockReturnValue(T0);
});

afterEach(() => {
  clock.mockRestore();
});

const pressUpdate = () => fireEvent.click(screen.getByRole("button", { name: /Update/ }));
const lostConnection = () => { throw new TypeError("Failed to fetch"); };

test("the first look at a player names the reason it failed", async () => {
  const cases = [
    [() => reply({ status: 200, message: "no words", code: "unavailable" }), texts.unavailable.title],
    [() => reply({ status: 200, message: "Rate Limit Reached", code: "rate_limited" }), texts.rate_limit.title],
    [lostConnection, texts.network.title],
    [() => reply({ status: 200, message: "boom", code: "error" }), texts.generic.title],
  ];
  for (const [rank, title] of cases) {
    stubApi({ rank });
    const view = await openProfile("/player/steam/PlayerA", { wait: false });
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    view.unmount();
  }
  // The page says it itself; a second message on top would only repeat it.
  expect(openNotification).not.toHaveBeenCalled();
});

test("a failed Update keeps the profile and says why it is not newer", async () => {
  const cases = [
    [() => reply({ status: 200, message: "Rate Limit Reached", code: "rate_limited" }), texts.rate_limit.description],
    [() => reply({ status: 200, message: "PUBG did not answer. Please try again in a minute.", code: "unavailable" }), texts.unavailable.description],
    [lostConnection, texts.network.description],
    [() => reply(null, 502), texts.network.description],
  ];
  for (const [failure, reason] of cases) {
    openNotification.mockReset();
    const api = stubApi();
    const view = await openProfile();
    api.answers.rank = failure;
    pressUpdate();

    await waitFor(() => expect(openNotification).toHaveBeenCalledTimes(1));
    expect(openNotification).toHaveBeenCalledWith("error", en.pages.player.refresh.failed, reason);
    expect(await screen.findByText("PlayerA")).toBeInTheDocument();
    expect(screen.queryByText(texts.retry)).not.toBeInTheDocument();
    view.unmount();
  }
});

test("a season that does not open leaves the season on screen and in the menu", async () => {
  const api = stubApi();
  await openProfile();
  api.answers.rank = () => reply({ status: 200, message: "Rate Limit Reached", code: "rate_limited" });
  fireEvent.click(screen.getByRole("button", { name: "Season 43 recap →" }));

  await waitFor(() => expect(openNotification).toHaveBeenCalledWith(
    "error", "Season #43 did not open", texts.rate_limit.description
  ));
  expect(await screen.findByRole("heading", { name: "Season 44 so far" })).toBeInTheDocument();
  openTab("Season");
  expect(document.querySelector(".player-season-select .ant-select-selection-item")).toHaveTextContent("Season #44 (Current)");

  // Coming back later refreshes the season on screen, not the one that failed.
  api.answers.rank = (body) => found(profileOf(body.gameId));
  comeBackAfter(clock, 61_000);
  await waitFor(() => expect(api.to("rank")).toHaveLength(3));
  expect(api.to("rank")[2].body.seasonId).toBeNull();
});

test("Update asks for the season being played without naming it, and is not a new search", async () => {
  const api = stubApi({
    rank: (body) => found(profileOf(body.gameId, body.seasonId ? { selectedSeasonId: S43, season: seasonOf(S43) } : {})),
  });
  await openProfile();
  pressUpdate();
  await waitFor(() => expect(api.to("rank")).toHaveLength(2));
  expect(api.to("rank")[1].body).toEqual({ platform: "steam", gameId: "PlayerA", seasonId: null, source: "refresh" });

  fireEvent.click(await screen.findByRole("button", { name: "Season 43 recap →" }));
  await screen.findByRole("heading", { name: "Season 43 · final" });
  pressUpdate();
  await waitFor(() => expect(api.to("rank")).toHaveLength(4));
  expect(api.to("rank")[3].body.seasonId).toBe(S43);
});

// Two requests for the same player look the same from outside; only the newer
// one may speak.
test("going A, B and back to A shows A, whatever the first request comes back with", async () => {
  const numbers = (kd) => found(profileOf("PlayerA", { segments: [{ stats: { kd: stat(kd) } }] }));
  const endings = [
    ["fails first", (first) => first.fail(new TypeError("Failed to fetch")), "before"],
    ["fails last", (first) => first.fail(new TypeError("Failed to fetch")), "after"],
    ["answers last", (first) => first.open(numbers(1.11)), "after"],
  ];
  for (const [name, end, when] of endings) {
    const [first, second] = [gate(), gate()];
    const waiting = [first, second];
    stubApi({ rank: (body) => (body.gameId === "PlayerA" ? waiting.shift().promise : found(profileOf(body.gameId))) });
    const view = await openProfile("/player/steam/PlayerA", { wait: false });
    goTo("PlayerB");
    await screen.findByText("PlayerB");
    goTo("PlayerA");
    if (when === "before") {
      end(first);
      await settle();
      expect(screen.getByRole("status"), name).toHaveTextContent(en.pages.player.loading);
    }
    second.open(numbers(2.22));
    expect(await screen.findByText("PlayerA"), name).toBeInTheDocument();
    if (when === "after") {
      end(first);
      await settle();
    }
    expect(screen.getByText("PlayerA"), name).toBeInTheDocument();
    expect(screen.getAllByText("2.22").length, name).toBeGreaterThan(0);
    expect(screen.queryByText("1.11"), name).not.toBeInTheDocument();
    expect(openNotification, name).not.toHaveBeenCalled();
    view.unmount();
  }
});

test("Try again after a failure clears the error once the player loads", async () => {
  const api = stubApi({ rank: lostConnection });
  await openProfile("/player/steam/PlayerA", { wait: false });
  await screen.findByRole("heading", { name: texts.network.title });
  api.answers.rank = () => found(profileOf("PlayerA"));
  fireEvent.click(screen.getByRole("button", { name: /Try again/ }));

  expect(await screen.findByText("PlayerA")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: texts.network.title })).not.toBeInTheDocument();
});

test("a refresh nobody asked for fails without a word and changes nothing", async () => {
  const failures = [
    () => reply(null, 502),
    () => reply({ status: 429, message: "Too many requests, please try again in a minute." }, 429),
    () => reply({ status: 200, message: "Rate Limit Reached", code: "rate_limited" }),
    lostConnection,
  ];
  for (const failure of failures) {
    const api = stubApi();
    const view = await openProfile();
    api.answers.rank = failure;
    comeBackAfter(clock, 61_000);
    await waitFor(() => expect(api.to("rank")).toHaveLength(2));
    await settle();

    expect(api.to("rank")[1].body.source).toBe("refresh");
    expect(screen.getByText("PlayerA")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /problem|lookups|load player/ })).not.toBeInTheDocument();
    expect(openNotification).not.toHaveBeenCalled();
    view.unmount();
  }
});

test("coming back to a past season refreshes that season", async () => {
  const past = () => found(profileOf("PlayerA", { selectedSeasonId: S43, season: seasonOf(S43) }));
  const api = stubApi({ rank: (body) => (body.seasonId === S43 ? past() : found(profileOf(body.gameId))) });
  await openProfile();
  fireEvent.click(screen.getByRole("button", { name: "Season 43 recap →" }));
  await screen.findByRole("heading", { name: "Season 43 · final" });

  comeBackAfter(clock, 61_000);
  await waitFor(() => expect(api.to("rank")).toHaveLength(3));
  await settle();
  expect(api.to("rank")[2].body).toEqual({ platform: "steam", gameId: "PlayerA", seasonId: S43, source: "refresh" });
  expect(screen.getByRole("heading", { name: "Season 43 · final" })).toBeInTheDocument();
});

// The page tells what is missing in its place, or folds what nobody will miss.
test("no request the page makes on its own raises a message when it is refused", async () => {
  const refused = () => reply({ status: 429, message: "Too many requests, please try again in a minute." }, 429);
  const asides = { extras: refused, reports: refused, launcher: refused, distribution: refused, locate: refused };
  const api = stubApi(asides);
  const view = await openProfile("/player/steam/PlayerA?tab=reports");
  expect(await within(pane()).findByText(en.pages.player.reports.fetchError)).toBeInTheDocument();
  view.unmount();

  api.answers.rank = () => reply({ status: 200, message: "Player not found", code: "not_found" });
  await openProfile("/player/steam/PlayerA", { wait: false });
  await screen.findByRole("heading", { name: texts.not_found.title });
  await settle();
  for (const endpoint of Object.keys(asides)) expect(api.to(endpoint), endpoint).not.toHaveLength(0);
  expect(openNotification).not.toHaveBeenCalled();
});

test("coming back while an Update is running starts nothing of its own", async () => {
  const api = stubApi();
  await openProfile();
  const update = gate();
  api.answers.rank = () => update.promise;
  pressUpdate();
  comeBackAfter(clock, 61_000);
  await settle();
  expect(api.to("rank")).toHaveLength(2);
  update.open(found(profileOf("PlayerA")));
  expect(await screen.findByText("PlayerA")).toBeInTheDocument();
});

test("a past season that is not updated is not said to be closed", async () => {
  const past = () => found(profileOf("PlayerA", { selectedSeasonId: S43, season: seasonOf(S43) }));
  const api = stubApi({ rank: past });
  await openProfile();
  api.answers.rank = lostConnection;
  pressUpdate();
  await waitFor(() => expect(openNotification).toHaveBeenCalledWith(
    "error", en.pages.player.refresh.failed, texts.network.description
  ));
});

test("a refresh nobody asked for does not trade a known rank for an unknown one", async () => {
  const withoutRank = { unanswered: ["ranked"], season: seasonOf(S44, { rankedInfo: null }) };
  const api = stubApi();
  await openProfile();
  api.answers.rank = () => found(profileOf("PlayerA", withoutRank));
  comeBackAfter(clock, 61_000);
  await waitFor(() => expect(api.to("rank")).toHaveLength(2));
  await settle();
  expect(screen.getAllByText("Gold 3").length).toBeGreaterThan(0);
  expect(screen.queryByText(en.pages.player.unanswered.rank)).not.toBeInTheDocument();

  // Asked for, it is shown with what it lacks; the next refresh may fill it in.
  pressUpdate();
  expect((await screen.findAllByText(en.pages.player.unanswered.rank)).length).toBeGreaterThan(0);
  api.answers.rank = () => found(profileOf("PlayerA"));
  comeBackAfter(clock, 61_000);
  expect((await screen.findAllByText("Gold 3")).length).toBeGreaterThan(0);
});

test("a refresh nobody asked for does not close one gap by opening another", async () => {
  const matches = { summary: { total: 1 }, items: [matchOf("m1")] };
  const api = stubApi({ rank: () => found(profileOf("PlayerA", { unanswered: ["matches"] })) });
  await openProfile("/player/steam/PlayerA?tab=matches");
  api.answers.rank = () => found(profileOf("PlayerA", { unanswered: ["ranked"], season: seasonOf(S44, { rankedInfo: null }), matches }));
  comeBackAfter(clock, 61_000);
  await waitFor(() => expect(api.to("rank")).toHaveLength(2));
  await settle();
  expect(screen.getAllByText("Gold 3").length).toBeGreaterThan(0);
  expect(screen.queryByText(en.pages.player.unanswered.rank)).not.toBeInTheDocument();

  api.answers.rank = () => found(profileOf("PlayerA", { matches }));
  comeBackAfter(clock, 61_000);
  await waitFor(() => expect(document.querySelectorAll(".player-match-item")).toHaveLength(1));
  expect(screen.getAllByText("Gold 3").length).toBeGreaterThan(0);
});

test("a refresh nobody asked for takes no matches off the list, but brings a new one in", async () => {
  // PUBG has no file of the ones left out.
  const listOf = (newest, ...leftOut) => {
    const ids = Array.from({ length: 8 }, (_, at) => newest - at).filter((id) => !leftOut.includes(id));
    return { summary: { total: ids.length }, items: ids.map((id) => matchOf(`m${id}`)), missing: leftOut.length };
  };
  const rows = () => document.querySelectorAll(".player-match-item").length;
  const api = stubApi({ rank: () => found(profileOf("PlayerA", { matches: listOf(8) })) });
  await openProfile("/player/steam/PlayerA?tab=matches");
  expect(rows()).toBe(8);

  api.answers.rank = () => found(profileOf("PlayerA", { matches: listOf(8, 8, 7, 6) }));
  comeBackAfter(clock, 61_000);
  await waitFor(() => expect(api.to("rank")).toHaveLength(2));
  await settle();
  expect(rows()).toBe(8);
  expect(screen.queryByText(/Not all recent matches/)).not.toBeInTheDocument();

  // Another match was played. Its file is missing, its result is not.
  const { stats, rankedInfo } = seasonOf();
  const season = seasonOf(S44, { stats: { ...stats, matchesPlayed: stat(71) }, rankedInfo: { ...rankedInfo, currentRankPoint: 1997 } });
  api.answers.rank = () => found(profileOf("PlayerA", { season, matches: listOf(9, 9) }));
  comeBackAfter(clock, 61_000);
  expect(await screen.findByText(/PUBG did not answer about 1 of them/)).toBeInTheDocument();
  expect(rows()).toBe(7);
  expect(document.querySelector(".player-rank-progress__details")).toHaveTextContent("1,997 RP");
});

test("an Update that fails after the visitor has left says nothing on the next page", async () => {
  const api = stubApi();
  await openProfile("/player/steam/PlayerB");
  goTo("PlayerA");
  await screen.findByText("PlayerA");
  const update = gate();
  api.answers.rank = () => update.promise;
  pressUpdate();
  fireEvent.click(screen.getByRole("button", { name: "leave" }));
  expect(await screen.findByText("another page")).toBeInTheDocument();
  update.fail(new TypeError("Failed to fetch"));
  await settle();
  expect(openNotification).not.toHaveBeenCalled();
});

test("a refresh that works puts the new numbers on the page", async () => {
  const api = stubApi();
  await openProfile();
  api.answers.rank = () => found(profileOf("PlayerA", { segments: [{ stats: { kd: stat(3.33) } }] }));
  comeBackAfter(clock, 61_000);
  expect((await screen.findAllByText("3.33")).length).toBeGreaterThan(0);
});

test("the page is a placeholder from its very first frame", async () => {
  stubApi({ rank: () => new Promise(() => {}) });
  const frames = [];
  const { default: PlayerPage } = await import("./PlayerPage");
  const { renderToString } = await import("react-dom/server");
  const { MemoryRouter, Route, Routes } = await import("react-router-dom");
  // A server render is exactly the first pass: no effect has run yet.
  frames.push(renderToString(
    <MemoryRouter initialEntries={["/player/steam/PlayerA"]}>
      <Routes><Route path="/player/:platform/:gameId" element={<PlayerPage />} /></Routes>
    </MemoryRouter>
  ));
  expect(frames[0]).toContain(en.pages.player.loading);
});

test("the reasons are said in Ukrainian too", async () => {
  setLanguage("ua");
  const api = stubApi();
  await openProfile();
  api.answers.rank = () => reply({ status: 200, message: "fetch failed" });
  fireEvent.click(screen.getByRole("button", { name: /Оновити/ }));
  await waitFor(() => expect(openNotification).toHaveBeenCalledWith(
    "error", ua.pages.player.refresh.failed, ua.pages.playerError.unavailable.description
  ));
});

test("the numbers say how old they are, and an older copy says that it is one", async () => {
  const at = (overrides) => () => found(profileOf("PlayerA", overrides));
  const MINUTE = 60 * 1000;
  const api = stubApi({ rank: at({ asOf: T0 - 12 * MINUTE, nextUpdateAt: T0 + 18 * MINUTE }) });
  await openProfile();
  expect(screen.getByText("Updated 12 minutes ago. New numbers in 18 minutes.")).toBeInTheDocument();

  api.answers.rank = at({ asOf: T0 - 40 * MINUTE, nextUpdateAt: T0 + 2 * MINUTE, stale: true });
  pressUpdate();
  expect(await screen.findByText(/^These are older numbers, from 40 minutes ago.* Try again in 2 minutes\.$/)).toBeInTheDocument();
});

test("an answer of an older server simply has no such line", async () => {
  stubApi();
  await openProfile();
  expect(document.querySelector(".profile-age")).toBeNull();
});
