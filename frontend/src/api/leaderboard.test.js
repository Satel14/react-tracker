import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("../component/Notification", () => ({ default: vi.fn() }));
import openNotification from "../component/Notification";
import { getLeaderboard, getSeasons } from "./leaderboard";

const realFetch = global.fetch;
beforeEach(() => {
  global.fetch = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ message: "down" }) }));
});
afterEach(() => {
  global.fetch = realFetch;
  vi.clearAllMocks();
});

test("a board that fails raises no toast, because the page says it in the table's place", async () => {
  await expect(getLeaderboard("pc-eu", "squad-fpp")).rejects.toMatchObject({ status: 503 });
  expect(openNotification).not.toHaveBeenCalled();
});

test("a season list that fails is told by a toast, the page has no place for it", async () => {
  await expect(getSeasons("pc-eu")).rejects.toMatchObject({ status: 503 });
  expect(openNotification).toHaveBeenCalledTimes(1);
});

test("the season is named only when one was picked", async () => {
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
  await getLeaderboard("pc-eu", "squad-fpp");
  await getLeaderboard("pc-eu", "squad-fpp", "division.bro.official.pc-2018-43");
  expect(global.fetch.mock.calls.map(([url]) => url.slice(url.indexOf("/leaderboard")))).toEqual([
    "/leaderboard/pc-eu/squad-fpp",
    "/leaderboard/pc-eu/squad-fpp?season=division.bro.official.pc-2018-43",
  ]);
});
