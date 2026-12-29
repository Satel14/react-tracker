import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAggregateHeatmap, getMatchAnalysis, getMatchReplay, getMatchScoreboard } from "./player";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("./fetch", () => ({ get, post, adoptResponse: vi.fn() }));

beforeEach(() => {
  get.mockReset();
});

describe("how long a match answer is remembered", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("for five minutes", async () => {
    vi.useFakeTimers();
    get.mockResolvedValue({ data: { players: [] } });
    await getMatchReplay("ttl-1", "steam", null, null);
    vi.advanceTimersByTime(5 * 60 * 1000 - 1);
    await getMatchReplay("ttl-1", "steam", null, null);
    expect(get).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await getMatchReplay("ttl-1", "steam", null, null);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("for the three matches opened last", async () => {
    get.mockResolvedValue({ data: { players: [] } });
    for (const id of ["cap-1", "cap-2", "cap-3", "cap-1", "cap-4"]) await getMatchReplay(id, "steam", null, null);
    expect(get).toHaveBeenCalledTimes(4);
    get.mockClear();
    for (const id of ["cap-1", "cap-3", "cap-4"]) await getMatchReplay(id, "steam", null, null);
    expect(get).not.toHaveBeenCalled();
    await getMatchReplay("cap-2", "steam", null, null);
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe("a match the visitor leaves before it is there", () => {
  const pending = () => {
    get.mockImplementation((_url, _notify, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    }));
  };

  it("is asked for afresh when he comes back at once", async () => {
    pending();
    const visit = new AbortController();
    const left = getMatchReplay("left-1", "steam", null, null, visit.signal);
    visit.abort();
    get.mockResolvedValue({ data: { players: [] } });
    await expect(getMatchReplay("left-1", "steam", null, null, new AbortController().signal)).resolves.toEqual({ data: { players: [] } });
    await expect(left).rejects.toThrow();
  });

  it("stays in memory when it was there already", async () => {
    get.mockResolvedValue({ data: { players: [] } });
    const visit = new AbortController();
    await getMatchReplay("left-2", "steam", null, null, visit.signal);
    visit.abort();
    await getMatchReplay("left-2", "steam", null, null);
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe("the scoreboard of a match", () => {
  const notThere = () => Object.assign(new Error("Not found"), { status: 404 });

  it("has a request of its own", async () => {
    get.mockResolvedValue({ data: { scoreboard: { teams: [] } } });
    await getMatchScoreboard("board-1", "steam", "account.me", "Me");
    expect(get.mock.calls).toEqual([
      ["/match/board-1/scoreboard?shard=steam&accountId=account.me&playerName=Me", false, { signal: undefined }],
    ]);
  });

  it("comes from the analysis on a server that has no such address, and is not fetched twice", async () => {
    const analysis = { data: { scoreboard: { teams: [] }, killFeed: [] } };
    get.mockImplementation((url) => (url.includes("/scoreboard") ? Promise.reject(notThere()) : Promise.resolve(analysis)));

    await expect(getMatchScoreboard("board-2", "steam", null, null)).resolves.toBe(analysis);
    await expect(getMatchAnalysis("board-2", "steam", null, null)).resolves.toBe(analysis);

    expect(get.mock.calls.map(([url]) => url)).toEqual([
      "/match/board-2/scoreboard?shard=steam",
      "/match/board-2/analysis?shard=steam",
    ]);
  });

  it("does not hide any other failure behind the analysis", async () => {
    get.mockRejectedValue(Object.assign(new Error("Too many"), { status: 429 }));
    await expect(getMatchScoreboard("board-3", "steam", null, null)).rejects.toMatchObject({ status: 429 });
    expect(get).toHaveBeenCalledTimes(1);
  });
});

it("asks for a heatmap without a toast: the Maps tab says itself what did not load", () => {
  const body = { shard: "steam", accountId: "account.me", playerName: "Me", map: "Baltic_Main", matchIds: ["m1"] };
  getAggregateHeatmap(body);
  expect(post).toHaveBeenCalledWith("/player/heatmap/aggregate", body, false);
});
