import { didNotAnswer, matchesNotLoaded, takesAway } from "./profileGaps";

test("only a part named in the answer is missing", () => {
  expect(didNotAnswer({ unanswered: ["ranked", "matches"] }, "ranked")).toBe(true);
  expect(didNotAnswer({ unanswered: ["ranked", "matches"] }, "season")).toBe(false);
});

// For some minutes after a deploy the page still talks to the old server.
test("an answer of an older server has no gaps to report", () => {
  for (const data of [null, {}, { unanswered: null }, { unanswered: "ranked" }]) {
    expect(didNotAnswer(data, "ranked"), JSON.stringify(data)).toBe(false);
    expect(takesAway({}, data), JSON.stringify(data)).toBe(false);
  }
  for (const missing of [undefined, null, 0, -1, "many"]) {
    expect(matchesNotLoaded({ matches: { missing } }), String(missing)).toBe(0);
  }
  expect(matchesNotLoaded(null)).toBe(0);
  expect(matchesNotLoaded({ matches: { missing: 3 } })).toBe(3);
});

describe("a newer answer takes something away", () => {
  const look = ({ unanswered, rows = 8, missing, played = 70 }) => ({
    unanswered,
    season: { stats: { matchesPlayed: { value: played } } },
    matches: { items: Array.from({ length: rows }, (_, id) => ({ id })), missing },
  });

  test.each([
    ["when it lacks the normal matches of the season", {}, { unanswered: ["season"] }],
    ["when it lacks the rank", {}, { unanswered: ["ranked"] }],
    ["when it lacks the match list", {}, { unanswered: ["matches"], rows: 0 }],
    ["when it closes one gap and opens another", { unanswered: ["matches"] }, { unanswered: ["ranked"] }],
    ["when matches have dropped out of the list", {}, { rows: 5, missing: 3 }],
    ["when even more of them have", { rows: 7, missing: 1 }, { rows: 5, missing: 3 }],
  ])("%s", (_name, shown, next) => {
    expect(takesAway(look(shown), look(next))).toBe(true);
  });

  test.each([
    ["when nothing is missing", {}, {}],
    ["when a gap has closed", { unanswered: ["ranked", "matches"], rows: 0 }, { unanswered: ["ranked"] }],
    ["when the page had no list and gets a part of it", { unanswered: ["matches"], rows: 0 }, { rows: 5, missing: 3 }],
    ["when the gaps are the ones on the page", { unanswered: ["ranked"], rows: 6, missing: 2 }, { unanswered: ["ranked"], rows: 6, missing: 2 }],
    // PUBG keeps a match for two weeks.
    ["when the oldest match has expired", { rows: 5 }, { rows: 4 }],
    ["when every match is still there and a newer one is not", { rows: 5 }, { rows: 5, missing: 1 }],
    // The file of the last match may come late, or never: its result still counts.
    ["when another match was played and one is not here", {}, { rows: 7, missing: 1, played: 71 }],
  ])("not %s", (_name, shown, next) => {
    expect(takesAway(look(shown), look(next))).toBe(false);
  });
});
