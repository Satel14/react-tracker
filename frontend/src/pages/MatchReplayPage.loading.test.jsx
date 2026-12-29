import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MatchReplayPage from "./MatchReplayPage";
import { getMatchAnalysis, getMatchReplay, getMatchScoreboard } from "../api/player";

vi.mock("../api/player", () => ({
  getMatchReplay: vi.fn(),
  getMatchAnalysis: vi.fn(),
  getMatchScoreboard: vi.fn(),
}));

const board = (name) => ({
  teams: [{ rank: 1, teamId: 1, won: true, isFocalTeam: true, players: [
    { name, accountId: "account.sg", kills: 2, damageDealt: 200, assists: 0, DBNOs: 0, headshotKills: 0, timeSurvived: 100, isFocal: true },
  ] }],
});
const about = { matchId: "m1", rawMapName: "Baltic_Main", mapName: "Erangel", mapMax: 8160, duration: 100, focalAccountId: "account.me", focalTeamId: 1 };

const scoreboardAnswer = (name = "BoardGuy") => ({ status: 200, data: { ...about, scoreboard: board(name) } });
const analysisAnswer = (extra = {}) => ({
  status: 200,
  data: {
    ...about,
    region: "eu", weather: "Clear",
    scoreboard: board("AnalysisGuy"),
    killFeed: [
      { t: 10, killerName: "Me", killerAccountId: "account.me", victimName: "Foe", weapon: "M416", distance: 5, kx: 1, ky: 1, vx: 2, vy: 2, isFocalKill: true },
      { t: 50, killerName: "Ann", victimName: "Bob", weapon: "AKM", distance: 9, kx: 1, ky: 1, vx: 2, vy: 2 },
    ],
    damage: null, timeline: null, loadout: null,
    ...extra,
  },
});
const replayAnswer = () => ({
  status: 200,
  data: {
    ...about, totalPlayers: 1, totalTeams: 1,
    players: [{ name: "Me", accountId: "account.me", teamId: 1, isFocal: true, positions: [{ t: 0, x: 10, y: 10 }], deathTime: null, dropTime: null }],
    kills: [], zones: [],
  },
});

let go;
// RouterLayout reads the location, so every address change renders the page
// again from above, and the page then gets a new `t`.
const Layout = () => {
  useLocation();
  go = useNavigate();
  return (
    <Routes>
      <Route path="/match/:platform/:matchId/replay" element={<MatchReplayPage />} />
    </Routes>
  );
};

const show = (path) => render(<MemoryRouter initialEntries={[path]}><Layout /></MemoryRouter>);
const at = (tab, id = "m1") => `/match/steam/${id}/replay?accountId=account.me&playerName=Me${tab ? `&tab=${tab}` : ""}`;
const openTab = async (name) => {
  await act(async () => { fireEvent.click(screen.getByRole("tab", { name: `pages.match.tab${name}` })); });
};

beforeEach(() => {
  getMatchReplay.mockReset().mockImplementation(() => Promise.resolve(replayAnswer()));
  getMatchAnalysis.mockReset().mockImplementation(() => Promise.resolve(analysisAnswer()));
  getMatchScoreboard.mockReset().mockImplementation(() => Promise.resolve(scoreboardAnswer()));
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("what each tab asks for", () => {
  it("asks for the analysis once, however many tabs are opened after it", async () => {
    show(at("kills"));
    expect(await screen.findByText("Foe")).toBeInTheDocument();
    fireEvent.click(screen.getByText("pages.match.filterFocal"));
    expect(screen.queryByText("Bob")).toBeNull();

    for (const name of ["Damage", "Timeline", "Loadout", "Kills"]) {
      await openTab(name);
      expect(screen.queryByRole("status")).toBeNull();
    }

    expect(getMatchAnalysis).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Foe")).toBeInTheDocument();
    expect(screen.queryByText("Bob")).toBeNull();
  });

  it("opens a lobby link without asking for the replay or the analysis", async () => {
    show(at("scoreboard"));
    expect(await screen.findByText("BoardGuy")).toBeInTheDocument();
    expect(getMatchScoreboard).toHaveBeenCalledWith("m1", "steam", "account.me", "Me", expect.anything());
    expect(getMatchScoreboard).toHaveBeenCalledTimes(1);
    expect(getMatchReplay).not.toHaveBeenCalled();
    expect(getMatchAnalysis).not.toHaveBeenCalled();
  });

  it("asks for the replay the first time its tab is opened, and only then", async () => {
    show(at("scoreboard"));
    await screen.findByText("BoardGuy");

    await openTab("Replay");
    expect(await screen.findByRole("img", { name: /erangel/i })).toBeInTheDocument();
    await openTab("Kills");
    await openTab("Replay");

    expect(getMatchReplay).toHaveBeenCalledTimes(1);
  });

  it("takes the scoreboard from the analysis when that is already here", async () => {
    show(at("kills"));
    await screen.findByText("Foe");
    await openTab("Scoreboard");
    expect(screen.getByText("AnalysisGuy")).toBeInTheDocument();
    expect(getMatchScoreboard).not.toHaveBeenCalled();
  });

  it("names the map, the server and the weather from whichever answer has them", async () => {
    const { container } = show(at("scoreboard"));
    await screen.findByText("BoardGuy");
    expect(container.querySelector(".match-replay__title").textContent).toContain("Erangel");
    expect(container.querySelector(".match-replay__meta").textContent).toBe("");

    await openTab("Kills");
    const meta = container.querySelector(".match-replay__meta").textContent;
    expect(meta).toContain("EU");
    expect(meta).toContain("Clear");
  });

  it("drops an answer that belongs to the match before", async () => {
    let answerFirst;
    getMatchScoreboard.mockImplementation((id) =>
      id === "m1" ? new Promise((resolve) => { answerFirst = resolve; }) : Promise.resolve(scoreboardAnswer("SecondGuy"))
    );
    show(at("scoreboard"));
    await act(async () => { go(at("scoreboard", "m2")); });
    expect(await screen.findByText("SecondGuy")).toBeInTheDocument();

    await act(async () => { answerFirst(scoreboardAnswer("FirstGuy")); });
    expect(screen.getByText("SecondGuy")).toBeInTheDocument();
    expect(screen.queryByText("FirstGuy")).toBeNull();
  });

  // The server prepares one match at a time, and two in line for one visitor:
  // without this the matches he has left keep the next one waiting.
  it("lets go of a match the visitor has left, and only of that one", async () => {
    const signals = [];
    getMatchReplay.mockImplementation((...asked) => { signals.push(asked[4]); return new Promise(() => {}); });
    const { unmount } = show(at("replay"));
    expect(signals[0].aborted).toBe(false);
    await openTab("Kills");
    expect(signals[0].aborted).toBe(false);

    await act(async () => { go(at("replay", "m2")); });
    expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
    expect(screen.queryByRole("alert")).toBeNull();

    unmount();
    expect(signals[1].aborted).toBe(true);
  });

  // As React does it in development: every effect runs, is taken back and runs again.
  it("does not show a request it has taken back itself as a failure", async () => {
    getMatchReplay.mockImplementation((...asked) => new Promise((resolve, reject) => {
      asked[4].addEventListener("abort", () => reject(asked[4].reason));
    }));
    render(<React.StrictMode><MemoryRouter initialEntries={[at("replay")]}><Layout /></MemoryRouter></React.StrictMode>);
    await act(async () => {});
    expect(getMatchReplay).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers no second try when the day's limit is used up", async () => {
    getMatchReplay.mockRejectedValue(Object.assign(new Error("Too much"), { status: 503, payload: { status: 503, code: "daily_limit" } }));
    show(at("replay"));
    expect(await screen.findByRole("alert")).toHaveTextContent("pages.match.failure.daily_limit");
    expect(screen.queryByRole("button", { name: "pages.playerError.retry" })).toBeNull();
  });

  it("does not fill the scoreboard of a match from the analysis of the one before", async () => {
    show(at("kills"));
    await screen.findByText("Foe");
    await act(async () => { go(at("scoreboard", "m2")); });
    expect(await screen.findByText("BoardGuy")).toBeInTheDocument();
    expect(screen.queryByText("AnalysisGuy")).toBeNull();
  });

  it("starts the next match without the replay of the one before", async () => {
    show(at("replay"));
    await screen.findByRole("img", { name: /erangel/i });
    getMatchReplay.mockReturnValue(new Promise(() => {}));
    await act(async () => { go(at("replay", "m2")); });
    expect(screen.queryByRole("img", { name: /erangel/i })).toBeNull();
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});

describe("when an answer does not come", () => {
  it.each([
    ["not_found", { status: 200, message: "Match not found", code: "not_found" }],
    ["not_found", { status: 200, message: "Match not found" }],
    ["rate_limit", { status: 200, message: "Rate Limit Reached", code: "rate_limited" }],
    ["rate_limit", { status: 200, message: "Rate Limit Reached" }],
    ["unavailable", { status: 200, message: "PUBG did not answer.", code: "unavailable" }],
  ])("explains %s in the visitor's words", async (kind, body) => {
    getMatchScoreboard.mockResolvedValue(body);
    show(at("scoreboard"));
    expect(await screen.findByText(`pages.match.failure.${kind}`)).toBeInTheDocument();
    expect(screen.queryByText(body.message)).toBeNull();
  });

  it("never prints the server's own words for a failure it cannot name", async () => {
    getMatchAnalysis.mockResolvedValue({ status: 200, message: "Telemetry payload malformed", code: "error" });
    show(at("damage"));
    expect(await screen.findByText("pages.match.error")).toBeInTheDocument();
    expect(screen.queryByText("Telemetry payload malformed")).toBeNull();
  });

  it("asks again on Retry and shows what comes", async () => {
    // A full waiting line is the one failure the API sends as HTTP 503.
    getMatchReplay.mockRejectedValueOnce(
      Object.assign(new Error("Too many matches"), { status: 503, payload: { status: 503, code: "busy" } })
    );
    show(at("replay"));
    expect(await screen.findByText("pages.match.failure.busy")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "pages.playerError.retry" }));
    expect(await screen.findByRole("img", { name: /erangel/i })).toBeInTheDocument();
    expect(getMatchReplay).toHaveBeenCalledTimes(2);
  });

  it("shows the placeholder instead of the old failure while it asks again", async () => {
    getMatchReplay.mockRejectedValueOnce(new Error("Failed to fetch")).mockReturnValue(new Promise(() => {}));
    show(at("replay"));
    fireEvent.click(await screen.findByRole("button", { name: "pages.playerError.retry" }));
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["a match PUBG has deleted", "Match not found", "not_found"],
    ["a map that has no replay", "No replay for this mode", "no_replay"],
  ])("offers no Retry for %s", async (_name, message, kind) => {
    getMatchReplay.mockResolvedValue({ status: 200, message, code: "not_found" });
    show(at("replay"));
    await screen.findByText(`pages.match.failure.${kind}`);
    expect(screen.queryByRole("button", { name: "pages.playerError.retry" })).toBeNull();
  });

  it("does not ask again just because another tab was opened", async () => {
    getMatchAnalysis.mockRejectedValue(new Error("Failed to fetch"));
    show(at("kills"));
    await screen.findByText("pages.match.failure.network");
    await openTab("Damage");
    expect(getMatchAnalysis).toHaveBeenCalledTimes(1);
  });

  it("keeps a loaded scoreboard when the analysis fails", async () => {
    getMatchAnalysis.mockRejectedValue(new Error("Failed to fetch"));
    show(at("scoreboard"));
    await screen.findByText("BoardGuy");
    await openTab("Kills");
    await screen.findByText("pages.match.failure.network");
    await openTab("Scoreboard");
    expect(screen.getByText("BoardGuy")).toBeInTheDocument();
  });
});
