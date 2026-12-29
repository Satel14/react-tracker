import { describe, expect, it } from "vitest";
import { isSteamLink, steamLinkTarget } from "./steamLink";

const NUMBER = "76561198000000001";

describe("isSteamLink", () => {
  it.each([
    "https://steamcommunity.com/id/kolya_ua",
    "http://steamcommunity.com/profiles/76561198000000001",
    "steamcommunity.com/id/kolya_ua/",
    "https://SteamCommunity.com/id/kolya_ua?l=english",
  ])("knows %s", (text) => expect(isSteamLink(text)).toBe(true));

  it.each(["Neo", "steam", "account.0123", "https://example.com/id/Neo"])(
    "leaves %s to the ordinary search",
    (text) => expect(isSteamLink(text)).toBe(false),
  );
});

describe("steamLinkTarget", () => {
  it.each([
    ["the custom address", { status: 200, data: "kolya_ua", steamId: NUMBER }, { name: "kolya_ua" }],
    ["a custom address made of digits, sent as a number", { status: 200, data: 1234567 }, { name: "1234567" }],
    ["a number only", { status: 200, data: null, steamId: NUMBER }, { problem: "steamId" }],
    ["a number in place of the name", { status: 200, data: NUMBER }, { problem: "steamId" }],
    ["nothing at that address", { status: 200, data: null, steamId: null }, { problem: "notFound" }],
    ["an empty answer", { status: 200 }, { problem: "notFound" }],
    ["a failure with a code", { status: 200, message: "Steam is down", code: "unavailable" }, { problem: "failed" }],
    ["Steam's own not found", { status: 200, message: "Steam profile request failed: 404", code: "not_found" }, { problem: "notFound" }],
    ["a failure from before the codes", { status: 200, message: "Steam is down" }, { problem: "failed" }],
  ])("reads %s", (_case, answer, expected) => expect(steamLinkTarget(answer)).toEqual(expected));
});
