import { classifyPlayerError } from "./playerError";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

const failed = (message, details) => Object.assign(new Error(message), details);

test("classifies a 200-wrapped rate limit message as rate_limit", () => {
  const result = classifyPlayerError("Rate limit exceeded, try again soon");
  expect(result.code).toBe("rate_limit");
  expect(result.message).toBe("Rate limit exceeded, try again soon");
});

test("classifies a private-profile message as private", () => {
  expect(classifyPlayerError("This profile is private").code).toBe("private");
});

test("classifies a not-found message as not_found", () => {
  expect(classifyPlayerError("Player not found").code).toBe("not_found");
});

test("classifies network and fetch failures as network", () => {
  expect(classifyPlayerError("Network error while contacting API").code).toBe("network");
  expect(classifyPlayerError("Failed to fetch").code).toBe("network");
});

test("falls back to generic for unrecognized messages", () => {
  expect(classifyPlayerError("Something unexpected happened").code).toBe("generic");
});

test("returns generic with null message when the message is missing", () => {
  const result = classifyPlayerError(undefined);
  expect(result.code).toBe("generic");
  expect(result.message).toBeNull();
});

test("matches keywords case-insensitively", () => {
  expect(classifyPlayerError("RATE LIMIT reached").code).toBe("rate_limit");
});

test("the code in an answer decides, whatever its message says", () => {
  const cases = [
    ["not_found", "not_found"],
    ["rate_limited", "rate_limit"],
    ["unavailable", "unavailable"],
    ["busy", "busy"],
    ["daily_limit", "daily_limit"],
    ["error", "generic"],
  ];
  for (const [code, expected] of cases) {
    const body = { status: 200, message: "fetch of a private Rate Limit not found", code };
    expect(classifyPlayerError(body), code).toEqual({ code: expected, message: body.message });
  }
});

test("a code that arrives with a refused request is read as well", () => {
  const refused = failed("Too many matches", { status: 503, payload: { status: 503, code: "busy" } });
  expect(classifyPlayerError(refused).code).toBe("busy");
});

test("an answer without a code is still read by its message", () => {
  expect(classifyPlayerError({ status: 200, message: "Player not found" }).code).toBe("not_found");
  expect(classifyPlayerError({ status: 200, message: "Rate Limit Reached" }).code).toBe("rate_limit");
  expect(classifyPlayerError({ status: 200, message: "boom", code: "unheard_of" }).code).toBe("generic");
});

// The site answered, so the visitor's own connection works: what failed is the
// request from the site to PUBG.
test("PUBG not answering is never blamed on the visitor's connection", () => {
  for (const message of ["fetch failed", "PUBG API Error: Bad Gateway", "PUBG did not answer. Please try again in a minute."]) {
    expect(classifyPlayerError({ status: 200, message }).code, message).toBe("unavailable");
  }
});

test("a lost connection is recognised in every browser's words", () => {
  for (const message of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."]) {
    expect(classifyPlayerError(new TypeError(message)).code, message).toBe("network");
  }
});

test("the site's own time limit is a connection problem, not an unknown error", () => {
  expect(classifyPlayerError(failed("Request timed out after 45000ms", { timeout: true })).code).toBe("network");
  expect(classifyPlayerError("Request timed out after 45000ms").code).toBe("network");
});

test("a refused request is told by its status when it names no code", () => {
  const cases = [[422, "not_found"], [429, "rate_limit"], [502, "network"], [503, "network"], [504, "network"], [500, "generic"]];
  for (const [status, expected] of cases) {
    expect(classifyPlayerError(failed("Invalid request", { status, payload: null })).code, String(status)).toBe(expected);
  }
});

test("every code has its texts in both languages", () => {
  for (const code of ["not_found", "rate_limit", "private", "network", "unavailable", "busy", "daily_limit", "generic"]) {
    for (const [language, dictionary] of [["en", en], ["ua", ua]]) {
      for (const part of ["title", "description", "tips"]) {
        expect(dictionary.pages.playerError[code]?.[part], `${language} ${code}.${part}`).toEqual(expect.any(String));
      }
    }
  }
});

test("the texts of a failure are written for a player, not for a programmer", () => {
  for (const code of ["not_found", "rate_limit", "private", "network", "unavailable", "busy", "daily_limit", "generic"]) {
    const texts = [en, ua].flatMap((dictionary) => Object.values(dictionary.pages.playerError[code] || {})).join(" ");
    expect(texts, code).not.toMatch(/\bAPI\b|cache|backend|кеш|бекенд/i);
  }
});
