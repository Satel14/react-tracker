import { didNotAnswer, gapsIn, matchesNotLoaded } from "./profileGaps";

test("only a part named in the answer is missing", () => {
  expect(didNotAnswer({ unanswered: ["ranked", "matches"] }, "ranked")).toBe(true);
  expect(didNotAnswer({ unanswered: ["ranked", "matches"] }, "season")).toBe(false);
});

// For some minutes after a deploy the page still talks to the old server.
test("an answer of an older server has no gaps to report", () => {
  for (const data of [null, {}, { unanswered: null }, { unanswered: "ranked" }]) {
    expect(didNotAnswer(data, "ranked"), JSON.stringify(data)).toBe(false);
    expect(gapsIn(data), JSON.stringify(data)).toBe(0);
  }
  for (const missing of [undefined, null, 0, -1, "many"]) {
    expect(matchesNotLoaded({ matches: { missing } }), String(missing)).toBe(0);
  }
  expect(matchesNotLoaded(null)).toBe(0);
  expect(matchesNotLoaded({ matches: { missing: 3 } })).toBe(3);
});
