import { describe, expect, it } from "vitest";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import { matchFailureKind } from "./matchError";

const failed = (message, extra) => Object.assign(new Error(message), extra);

describe("matchFailureKind", () => {
  it.each(["not_found", "rate_limited", "busy", "unavailable"])("reads the code %s the server sends", (code) => {
    expect(matchFailureKind({ status: 200, message: "anything", code })).toBe(code);
  });

  it("reads the message of a server that sends no code", () => {
    expect(matchFailureKind({ status: 200, message: "Match not found" })).toBe("not_found");
    expect(matchFailureKind({ status: 200, message: "Rate Limit Reached" })).toBe("rate_limited");
  });

  it("knows a refusal by its HTTP status", () => {
    const error = failed("Too many requests, please try again in a minute.", { status: 429, payload: { status: 429 } });
    expect(matchFailureKind(error)).toBe("rate_limited");
  });

  it("does not blame the connection when the server did answer", () => {
    expect(matchFailureKind({ status: 200, message: "Telemetry fetch failed: 503" })).toBeNull();
    expect(matchFailureKind(failed("Request failed with status 502", { status: 502, payload: null }))).toBeNull();
  });

  it("tells no connection from no answer in time", () => {
    expect(matchFailureKind(new TypeError("Load failed"))).toBe("network");
    expect(matchFailureKind(failed("Request timed out after 45000ms", { timeout: true }))).toBe("busy");
  });

  it("names nothing it does not know", () => {
    expect(matchFailureKind({ status: 200, message: "Something odd", code: "error" })).toBeNull();
    expect(matchFailureKind({})).toBeNull();
  });
});

it("has a text for every kind in both languages", () => {
  for (const dictionary of [en, ua]) {
    expect(Object.keys(dictionary.pages.match.failure).sort()).toEqual(
      ["busy", "network", "not_found", "rate_limited", "unavailable"]
    );
  }
});
