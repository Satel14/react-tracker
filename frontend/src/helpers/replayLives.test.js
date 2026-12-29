import { backSince, diedAt, readOut } from "./replayLives";

test("readOut keeps usable pairs in time order and nothing else", () => {
  expect(readOut([[50, 90], [10, 40]])).toEqual([[10, 40], [50, 90]]);
  expect(readOut([[10, null], [null, 20], [30, 30], [40, 20], ["1", 2], 7, null, [5, 6]])).toEqual([[5, 6]]);
  for (const missing of [undefined, null, {}, "x", []]) expect(readOut(missing)).toEqual([]);
});

test("diedAt names the death in force, and none while the player is in the match", () => {
  const player = { out: [[10, 40]], deathTime: 90 };
  expect([5, 10, 39.9, 40, 89, 90, 500].map((t) => diedAt(player, t))).toEqual([null, 10, 10, null, null, 90, 90]);
  expect(diedAt({ deathTime: null }, 500)).toBeNull();
  expect(diedAt({ out: [[10, 40]], deathTime: null }, 500)).toBeNull();
});

test("backSince is the last return before t", () => {
  const player = { out: [[10, 40], [50, 90]], deathTime: null };
  expect([5, 20, 40, 60, 95].map((t) => backSince(player, t))).toEqual([-Infinity, -Infinity, 40, 40, 90]);
  expect(backSince({ deathTime: 5 }, 9)).toBe(-Infinity);
});
