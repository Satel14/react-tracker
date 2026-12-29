import { describe, expect, it } from "vitest";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import { matchFailureKind } from "./matchError";
import { classifyPlayerError } from "./playerError";

const failed = (message, extra) => Object.assign(new Error(message), extra);

describe("matchFailureKind", () => {
  it.each([
    ["not_found", "not_found"],
    ["rate_limited", "rate_limit"],
    ["unavailable", "unavailable"],
    ["busy", "busy"],
    ["daily_limit", "daily_limit"],
  ])("reads the code %s the server sends", (code, kind) => {
    expect(matchFailureKind({ status: 200, message: "anything", code })).toBe(kind);
  });

  it("reads the message of a server that sends no code", () => {
    expect(matchFailureKind({ status: 200, message: "Match not found" })).toBe("not_found");
    expect(matchFailureKind({ status: 200, message: "Rate Limit Reached" })).toBe("rate_limit");
  });

  it("knows a full waiting line from a server that is down, though both are 503", () => {
    expect(matchFailureKind(failed("Too many matches", { status: 503, payload: { status: 503, code: "busy" } }))).toBe("busy");
    expect(matchFailureKind(failed("Request failed with status 503", { status: 503, payload: null }))).toBe("network");
  });

  it("knows a refusal by its HTTP status", () => {
    const error = failed("Too many requests, please try again in a minute.", { status: 429, payload: { status: 429 } });
    expect(matchFailureKind(error)).toBe("rate_limit");
  });

  it("tells no connection from no answer in time", () => {
    expect(matchFailureKind(new TypeError("Load failed"))).toBe("network");
    expect(matchFailureKind(failed("Request timed out after 45000ms", { timeout: true }))).toBe("busy");
  });

  it("does not call a mode without a replay a deleted match", () => {
    expect(matchFailureKind({ status: 200, message: "No replay for this mode", code: "not_found" })).toBe("no_replay");
  });

  it("names nothing it does not know", () => {
    expect(matchFailureKind({ status: 200, message: "Something odd", code: "error" })).toBeNull();
    expect(matchFailureKind({})).toBeNull();
  });
});

it("has a text for every kind in both languages", () => {
  for (const dictionary of [en, ua]) {
    expect(Object.keys(dictionary.pages.match.failure).sort()).toEqual(
      ["busy", "daily_limit", "network", "no_replay", "not_found", "rate_limit", "unavailable"]
    );
  }
});

// They print pages.playerError.<code> for whatever the shared helper returns.
it.each(["unavailable", "busy"])("has the texts the profile and Compare show for %s", (code) => {
  expect(classifyPlayerError({ status: 200, message: "", code }).code).toBe(code);
  for (const dictionary of [en, ua]) {
    expect(Object.keys(dictionary.pages.playerError[code] || {})).toEqual(["title", "description", "tips"]);
  }
});
