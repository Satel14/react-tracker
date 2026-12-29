import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const adoptResponse = vi.fn();

vi.mock("./fetch", () => ({
  get: (...args) => get(...args),
  post: (...args) => post(...args),
  adoptResponse: (...args) => adoptResponse(...args),
}));

import { getMatchReplay, getPlayerData, prefetchMatchReplay } from "./player";
import { API_TIMEOUT_MS } from "./apiBase";
import { RANK_PRELOAD_GLOBAL } from "./rankPreload";
import { getLiveSnapshot, getPlayerSteamName, getRecentSearches } from "./player";

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  adoptResponse.mockReset();
});

describe("replay request cache", () => {
  it("reuses an intent-prefetch request when the replay page opens", async () => {
    const response = { data: { matchId: "cache-1", players: [] } };
    get.mockResolvedValue(response);

    const prefetched = prefetchMatchReplay("cache-1", "steam", "account.me", "Me");
    const opened = getMatchReplay("cache-1", "steam", "account.me", "Me");

    expect(opened).toBe(prefetched);
    await expect(opened).resolves.toBe(response);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(
      "/match/cache-1/replay?shard=steam&accountId=account.me&playerName=Me",
      false
    );
  });

  it("drops failed prefetches so opening the page can retry", async () => {
    get
      .mockRejectedValueOnce(new Error("temporary"))
      .mockResolvedValueOnce({ data: { matchId: "retry-1", players: [] } });

    await expect(prefetchMatchReplay("retry-1", "steam", null, null)).rejects.toThrow("temporary");
    await expect(getMatchReplay("retry-1", "steam", null, null)).resolves.toMatchObject({
      data: { matchId: "retry-1" },
    });

    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1][1]).toBe(false);
  });

  it("asks again after an answer that carries only a message", async () => {
    get
      .mockResolvedValueOnce({ status: 200, message: "Rate Limit Reached", code: "rate_limited" })
      .mockResolvedValueOnce({ status: 200, data: { matchId: "retry-2", players: [] } });

    await expect(getMatchReplay("retry-2", "steam", null, null)).resolves.toMatchObject({ code: "rate_limited" });
    await expect(getMatchReplay("retry-2", "steam", null, null)).resolves.toMatchObject({
      data: { matchId: "retry-2" },
    });

    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe("adopting the inline rank preload", () => {
  afterEach(() => {
    delete globalThis[RANK_PRELOAD_GLOBAL];
  });

  const stash = (key, response) => {
    globalThis[RANK_PRELOAD_GLOBAL] = { key, response };
  };

  it("reads the response the inline script already has in flight instead of asking again", async () => {
    const wireResponse = { ok: true };
    const parsed = { data: { platformInfo: {} } };
    stash("steam|PlayerA", Promise.resolve(wireResponse));
    adoptResponse.mockResolvedValue(parsed);

    await expect(getPlayerData("steam", "PlayerA")).resolves.toBe(parsed);

    expect(post).not.toHaveBeenCalled();
    expect(adoptResponse).toHaveBeenCalledWith(wireResponse, true);
  });

  it("asks normally when the preload failed cheaply", async () => {
    // The inline script settles rather than rejecting, so a dead preload costs
    // nothing and the real request reports the failure.
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    stash("steam|PlayerA", Promise.resolve({
      preloadFailed: true,
      timedOut: false,
      startedAt: 1_000_000 - 200,
    }));
    post.mockResolvedValue({ data: {} });

    await getPlayerData("steam", "PlayerA");

    expect(adoptResponse).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith(
      "/player/rank",
      { platform: "steam", gameId: "PlayerA", seasonId: null },
      true,
      { timeoutMs: API_TIMEOUT_MS - 200 }
    );
    now.mockRestore();
  });

  // The preload already waited the full budget. Starting a fresh request on top
  // of it made the visitor sit through it twice -- about 90 s before anything
  // was said -- where the request had a single 45 s bound before the preload
  // existed.
  it("fails the lookup after a preload timeout instead of starting the wait over", async () => {
    stash("steam|PlayerA", Promise.resolve({ preloadFailed: true, timedOut: true }));
    post.mockResolvedValue({ data: {} });

    await expect(getPlayerData("steam", "PlayerA")).rejects.toMatchObject({ timeout: true });

    expect(post).not.toHaveBeenCalled();
    expect(adoptResponse).not.toHaveBeenCalled();
  });

  it("reports a preload timeout in the words the normal request uses", async () => {
    stash("steam|PlayerA", Promise.resolve({ preloadFailed: true, timedOut: true }));

    await expect(getPlayerData("steam", "PlayerA")).rejects.toThrow(
      `Request timed out after ${API_TIMEOUT_MS}ms`
    );
  });

  // The bound the lookup had before the preload existed was 45 s in total, and
  // it has to stay 45 s in total: a preload that failed late must hand the
  // fallback what is left of the budget, not a fresh one.
  it("gives the fallback only what is left of the wait after a late preload failure", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    stash("steam|PlayerA", Promise.resolve({
      preloadFailed: true,
      timedOut: false,
      startedAt: 1_000_000 - 40_000,
    }));
    post.mockResolvedValue({ data: {} });

    await getPlayerData("steam", "PlayerA");

    expect(post).toHaveBeenCalledWith(
      "/player/rank",
      { platform: "steam", gameId: "PlayerA", seasonId: null },
      true,
      { timeoutMs: 5_000 }
    );
    now.mockRestore();
  });

  it("does not start a second wait when the preload already spent the budget failing", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    stash("steam|PlayerA", Promise.resolve({
      preloadFailed: true,
      timedOut: false,
      startedAt: 1_000_000 - 50_000,
    }));
    post.mockResolvedValue({ data: {} });

    await expect(getPlayerData("steam", "PlayerA")).rejects.toMatchObject({ timeout: true });

    expect(post).not.toHaveBeenCalled();
    now.mockRestore();
  });

  it("still asks normally if the preload left something unrecognisable behind", async () => {
    stash("steam|PlayerA", Promise.resolve(null));
    post.mockResolvedValue({ data: {} });

    await getPlayerData("steam", "PlayerA");

    expect(post).toHaveBeenCalledTimes(1);
  });

  it("asks normally for a player the preload was not started for", async () => {
    stash("steam|PlayerA", Promise.resolve({ ok: true }));
    post.mockResolvedValue({ data: {} });

    await getPlayerData("steam", "PlayerB");

    expect(adoptResponse).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith("/player/rank", { platform: "steam", gameId: "PlayerB", seasonId: null }, true);
  });

  it("asks normally when a past season is requested, which the preload never fetched", async () => {
    stash("steam|PlayerA", Promise.resolve({ ok: true }));
    post.mockResolvedValue({ data: {} });

    await getPlayerData("steam", "PlayerA", "division.bro.official.pc-2018-42");

    expect(adoptResponse).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith(
      "/player/rank",
      { platform: "steam", gameId: "PlayerA", seasonId: "division.bro.official.pc-2018-42" },
      true
    );
  });

  it("refetches on the second lookup rather than replaying the page-load response", async () => {
    stash("steam|PlayerA", Promise.resolve({ ok: true }));
    adoptResponse.mockResolvedValue({ data: {} });
    post.mockResolvedValue({ data: {} });

    await getPlayerData("steam", "PlayerA");
    await getPlayerData("steam", "PlayerA");

    expect(adoptResponse).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("tells the server when nobody typed the lookup in, and raises no toast for it", async () => {
    post.mockResolvedValue({ data: {} });

    await getPlayerData("steam", "PlayerA", null, { notify: false, source: "refresh" });

    expect(post).toHaveBeenCalledWith(
      "/player/rank",
      { platform: "steam", gameId: "PlayerA", seasonId: null, source: "refresh" },
      false
    );
  });

  it("keeps quiet about a preloaded answer as well when asked to", async () => {
    const wireResponse = { ok: false };
    stash("steam|PlayerA", Promise.resolve(wireResponse));
    adoptResponse.mockResolvedValue({ data: {} });

    await getPlayerData("steam", "PlayerA", null, { notify: false });

    expect(adoptResponse).toHaveBeenCalledWith(wireResponse, false);
  });

  it("asks normally when nothing was preloaded at all", async () => {
    post.mockResolvedValue({ data: {} });

    await getPlayerData("steam", "PlayerA");

    expect(post).toHaveBeenCalledTimes(1);
  });
});

// The page fills these in by itself, or says in its own words that it could not.
describe("requests that raise no toast", () => {
  it.each([
    ["the live card", getLiveSnapshot, "/player/live"],
    ["the recent searches", getRecentSearches, "/player/recent"],
  ])("%s", async (_name, request, path) => {
    get.mockResolvedValue({ data: null });
    await request();
    expect(get).toHaveBeenCalledWith(path, false);
  });

  it("the overlay's lookup, which is not somebody's search either", async () => {
    post.mockResolvedValue({ data: null });
    await getPlayerData("steam", "Neo", null, { notify: false, source: "overlay" });
    expect(post).toHaveBeenCalledWith(
      "/player/rank",
      { platform: "steam", gameId: "Neo", seasonId: null, source: "overlay" },
      false
    );
  });

  it("a Steam link", async () => {
    post.mockResolvedValue({ data: null });
    await getPlayerSteamName("https://steamcommunity.com/id/Neo");
    expect(post).toHaveBeenCalledWith("/player/steamid", { text: "https://steamcommunity.com/id/Neo" }, false);
  });
});
