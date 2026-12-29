import { afterEach, beforeEach, expect, it, vi } from "vitest";

const get = vi.fn();

vi.mock("./fetch", () => ({
  get: (...args) => get(...args),
  post: vi.fn(),
}));

// The module remembers its last answers, so every test starts with a fresh one.
let getRankDistribution;

beforeEach(async () => {
  get.mockReset();
  vi.resetModules();
  ({ getRankDistribution } = await import("./census"));
});

afterEach(() => {
  vi.useRealTimers();
});

it("asks for the tier distribution over a window of days", async () => {
  get.mockResolvedValue({ data: {} });
  await getRankDistribution(14);
  expect(get).toHaveBeenCalledWith("/census/distribution?days=14", false);
});

it("defaults to the seven days the endpoint pools over", async () => {
  get.mockResolvedValue({ data: {} });
  await getRankDistribution();
  expect(get).toHaveBeenCalledWith("/census/distribution?days=7", false);
});

// The notification argument is deliberately false. A census that cannot be
// reached must not throw a toast over an article somebody came to read -- the
// section folds and the rest of the page carries on.
it("stays quiet when the census cannot be reached", async () => {
  get.mockRejectedValue(new Error("offline"));
  await expect(getRankDistribution()).rejects.toThrow("offline");
  expect(get).toHaveBeenCalledWith("/census/distribution?days=7", false);
});

// A profile shows the standing twice, and both places ask for themselves.
it("shares one request between everybody who asks for the same window", async () => {
  const answer = { data: { accounts: 9000 } };
  let arrive;
  get.mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
  const both = [getRankDistribution(7), getRankDistribution()];
  expect(get).toHaveBeenCalledTimes(1);
  arrive(answer);
  expect(await Promise.all(both)).toEqual([answer, answer]);
  expect(await getRankDistribution(7)).toBe(answer);
  expect(get).toHaveBeenCalledTimes(1);

  get.mockResolvedValue({ data: {} });
  await getRankDistribution(14);
  expect(get).toHaveBeenCalledTimes(2);
});

it("asks again once the answer is a few minutes old", async () => {
  vi.useFakeTimers();
  get.mockResolvedValue({ data: {} });
  await getRankDistribution();
  vi.advanceTimersByTime(4 * 60 * 1000);
  await getRankDistribution();
  expect(get).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2 * 60 * 1000);
  await getRankDistribution();
  expect(get).toHaveBeenCalledTimes(2);
});

it("does not remember a failure, whichever way it comes", async () => {
  get.mockRejectedValueOnce(new Error("offline"));
  await expect(getRankDistribution()).rejects.toThrow("offline");
  get.mockResolvedValueOnce({ status: 200, message: "census unavailable" });
  expect(await getRankDistribution()).toMatchObject({ message: "census unavailable" });
  get.mockResolvedValueOnce({ data: { accounts: 9000 } });
  expect(await getRankDistribution()).toMatchObject({ data: { accounts: 9000 } });
  expect(get).toHaveBeenCalledTimes(3);
});
