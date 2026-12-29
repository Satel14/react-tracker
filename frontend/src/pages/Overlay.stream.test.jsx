import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import Overlay from "./Overlay";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

const getPlayerData = vi.fn();

vi.mock("../api/player", () => ({
  getPlayerData: (...args) => getPlayerData(...args),
}));

const stat = (displayValue, value) => ({ displayValue, value });

const answer = (changes = {}) => ({
  status: 200,
  data: {
    data: {
      platformInfo: { platformUserHandle: "Neo" },
      season: { rankedInfo: { label: "Gold 3", currentRankPoint: 1972, iconUrl: "/images/ranks/opgg/gold-3.webp" } },
      segments: [{
        stats: {
          kd: stat("2.60", 2.6),
          wlPercentage: stat("7.5%", 7.5),
          avgDamage: stat("311", 311),
          matchesPlayed: stat("12,723", 12723),
        },
      }],
      matches: { items: [{ id: "m1", placement: 1 }] },
      ...changes,
    },
  },
});

const httpError = (status) => Object.assign(new Error(`Request failed with status ${status}`), { status });

beforeEach(() => {
  getPlayerData.mockReset();
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage("en");
});

afterEach(() => {
  vi.useRealTimers();
  setTranslations({});
});

const open = (query = "") =>
  render(
    <MemoryRouter initialEntries={[`/overlay/steam/Neo${query}`]}>
      <Link to="/overlay/steam/Trinity">to another player</Link>
      <Routes>
        <Route path="/overlay/:platform/:gameId" element={<Overlay />} />
      </Routes>
    </MemoryRouter>,
  );

const load = async (query) => {
  const view = open(query);
  await act(async () => {});
  return view;
};

const card = ({ container }) => container.querySelector(".overlay-card").textContent;

describe("the overlay on a stream", () => {
  test("asks quietly, and not as somebody's search", async () => {
    getPlayerData.mockResolvedValue(answer());
    await load();
    expect(getPlayerData).toHaveBeenCalledWith("steam", "Neo", null, { notify: false, source: "overlay" });
  });

  test("says which matches its numbers count", async () => {
    getPlayerData.mockResolvedValue(answer());
    await load();
    expect(screen.getByText(en.pages.overlay.scope)).toBeInTheDocument();
  });

  test.each([
    ["PUBG has no such player", () => Promise.resolve({ status: 200, message: "No player with this name", code: "not_found" })],
    ["the same from a server without codes", () => Promise.resolve({ status: 200, message: "Player not found" })],
    ["a name the server refuses", () => Promise.reject(httpError(422))],
  ])("says that the player was not found: %s", async (_case, request) => {
    getPlayerData.mockImplementation(request);
    expect(card(await load())).toBe(en.pages.overlay.errorNoPlayer);
  });

  test.each([
    ["the limit was reached", () => Promise.resolve({ status: 200, message: "Rate Limit Reached" })],
    ["a limit with a code", () => Promise.resolve({ status: 200, message: "Season not found right now", code: "rate_limited" })],
    ["PUBG is down", () => Promise.resolve({ status: 200, message: "PUBG did not answer", code: "unavailable" })],
    ["the server restarts", () => Promise.reject(httpError(502))],
    ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("does not call the player missing when %s", async (_case, request) => {
    getPlayerData.mockImplementation(request);
    expect(card(await load())).toBe(en.pages.overlay.errorGeneric);
  });

  test("keeps the card through a failed request, also in a tab the browser calls hidden", async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      getPlayerData.mockResolvedValueOnce(answer()).mockRejectedValue(httpError(502));
      const view = await load();
      await act(async () => { await vi.advanceTimersByTimeAsync(120 * 1000); });
      expect(getPlayerData).toHaveBeenCalledTimes(3);
      expect(card(view)).toContain("Neo");
      expect(card(view)).toContain("Gold 3");
    } finally {
      delete document.visibilityState;
    }
  });

  // A streamer's own 40 lookups a minute would be gone in half a one.
  test("does not ask more often than every half a minute, whatever its address says", async () => {
    vi.useFakeTimers();
    getPlayerData.mockResolvedValue(answer());
    await load("?refresh=1");
    await act(async () => { await vi.advanceTimersByTimeAsync(29 * 1000); });
    expect(getPlayerData).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(getPlayerData).toHaveBeenCalledTimes(2);
  });

  test("does not call a player unranked when PUBG did not answer about the rank", async () => {
    getPlayerData.mockResolvedValue(answer({ season: { rankedInfo: null }, unanswered: ["ranked"] }));
    const view = await load();
    expect(card(view)).toContain("Neo");
    expect(card(view)).not.toContain(en.pages.player.rank.unranked);
    expect(view.container.querySelector("img.overlay-card__rank")).toBeNull();
  });

  test("takes the old card down when it is opened for another player", async () => {
    getPlayerData.mockResolvedValueOnce(answer()).mockReturnValue(new Promise(() => {}));
    const view = await load();
    expect(card(view)).toContain("Neo");
    fireEvent.click(screen.getByText("to another player"));
    expect(card(view)).toBe(en.pages.overlay.loading);
  });

  test("ignores a late answer about the player before", async () => {
    let answerAboutNeo;
    getPlayerData
      .mockReturnValueOnce(new Promise((resolve) => { answerAboutNeo = resolve; }))
      .mockResolvedValue(answer({ platformInfo: { platformUserHandle: "Trinity" } }));
    const view = await load();
    fireEvent.click(screen.getByText("to another player"));
    await act(async () => { answerAboutNeo(answer()); });
    expect(card(view)).toContain("Trinity");
    expect(card(view)).not.toContain("Neo");
  });
});

// PUBG may leave the rank or the matches out of an answer for as long as it has
// trouble, and a stream goes on for hours.
describe("an answer with a part missing", () => {
  const platinum = { rankedInfo: { label: "Platinum 5", currentRankPoint: 2010 } };
  const played = (count) => [{ stats: { matchesPlayed: stat(String(count), count) } }];

  const loadInTurn = async (...answers) => {
    vi.useFakeTimers();
    for (const one of answers) getPlayerData.mockResolvedValueOnce(one);
    const view = await load();
    for (let i = 1; i < answers.length; i += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(60 * 1000); });
    }
    expect(getPlayerData).toHaveBeenCalledTimes(answers.length);
    return view;
  };
  const dots = (view) => view.container.querySelectorAll(".overlay-dot").length;

  test("takes nothing off the card, and the rest of it is shown", async () => {
    const view = await loadInTurn(
      answer(),
      answer({ season: null, segments: played(112), unanswered: ["season", "ranked"] }),
      answer({ season: null, segments: played(113), unanswered: ["season", "ranked"] }),
    );
    expect(card(view)).toContain("Gold 3 - 1,972 RP");
    expect(card(view)).toContain("113");
  });

  test("keeps the name when the answer has an account id in its place", async () => {
    const id = `account.${"a".repeat(32)}`;
    const view = await loadInTurn(answer(), answer({ platformInfo: { platformUserHandle: id } }));
    expect(card(view)).toContain("Neo");
    expect(card(view)).not.toContain("account.");
  });

  test("does not hold back a new rank when only the matches are missing", async () => {
    const view = await loadInTurn(
      answer(),
      answer({ season: platinum, matches: { items: [] }, unanswered: ["matches"] }),
    );
    expect(card(view)).toContain("Platinum 5 - 2,010 RP");
    expect(dots(view)).toBe(1);
  });

  test("does not hold back a new rank when only the numbers of the season are missing", async () => {
    const view = await loadInTurn(answer(), answer({ season: platinum, unanswered: ["season"] }));
    expect(card(view)).toContain("Platinum 5 - 2,010 RP");
  });

  test("fills what an even poorer first answer left open", async () => {
    const view = await loadInTurn(
      answer({ season: null, matches: { items: [] }, unanswered: ["season", "ranked", "matches"] }),
      answer({ matches: { items: [] }, unanswered: ["matches"] }),
      answer({ season: null, unanswered: ["season", "ranked"] }),
    );
    expect(card(view)).toContain("Gold 3 - 1,972 RP");
    expect(dots(view)).toBe(1);
  });

  test("leaves a rank nobody has told yet out, however often it is missing", async () => {
    const withoutRank = answer({ season: null, unanswered: ["season", "ranked"] });
    const view = await loadInTurn(withoutRank, withoutRank);
    expect(card(view)).toContain("Neo");
    expect(card(view)).not.toContain(en.pages.player.rank.unranked);
  });

  test("goes on calling a player unranked who was known to be", async () => {
    const view = await loadInTurn(
      answer({ season: { rankedInfo: null } }),
      answer({ season: null, unanswered: ["season", "ranked"] }),
    );
    expect(card(view)).toContain(en.pages.player.rank.unranked);
  });
});

describe("the overlay's language", () => {
  test("is the one in its address, from the first frame on", async () => {
    getPlayerData.mockResolvedValue(answer());
    const view = open("?lang=ua");
    expect(card(view)).toBe(ua.pages.overlay.loading);
    await act(async () => {});
    for (const label of ["statWin", "statAvgDmg", "statMatches", "lastMatches", "scope"]) {
      expect(card(view), label).toContain(ua.pages.overlay[label]);
    }
  });

  test("writes the numbers the way that language does", async () => {
    getPlayerData.mockResolvedValue(answer());
    const text = card(await load("?lang=ua"));
    expect(text).toContain("2,60");
    expect(text).toContain("7,5%");
    expect(text).toContain("12\u00a0723");
    expect(text).toContain("1\u00a0972 RP");
  });

  test("is English in English, whatever the server's own style", async () => {
    getPlayerData.mockResolvedValue(answer({
      segments: [{ stats: { kd: stat("2.60", 2.6), wlPercentage: stat("25%", 25), avgDamage: stat("311", 311), matchesPlayed: stat("12 723", 12723) } }],
    }));
    const text = card(await load());
    expect(text).toContain("2.60");
    expect(text).toContain("25%");
    expect(text).toContain("12,723");
    expect(text).toContain("Gold 3 - 1,972 RP");
  });

  test("translates the player without a rank", async () => {
    getPlayerData.mockResolvedValue(answer({ season: { rankedInfo: null } }));
    expect(card(await load("?lang=ua"))).toContain(ua.pages.player.rank.unranked);
  });

  test.each(["", "?lang=de", "?lang=constructor"])("follows the site's language without a known one in the address: %s", async (query) => {
    setLanguage("ua");
    getPlayerData.mockResolvedValue(answer());
    expect(card(await load(query))).toContain(ua.pages.overlay.statWin);
  });
});
