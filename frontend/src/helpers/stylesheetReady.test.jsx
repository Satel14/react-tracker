import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stylesheetReady } from "./stylesheetReady";

// The link the build writes: a preload that its own onload turns into a
// stylesheet, so "load" fires twice and only the second one means styled.
const addLink = () => {
  document.head.innerHTML = '<link rel="preload" as="style" href="/assets/index-abc.css">';
  const link = document.head.firstChild;
  let sheet = null;
  Object.defineProperty(link, "sheet", { get: () => sheet });
  return { link, apply: () => { sheet = {}; } };
};

const settled = async (promise) => {
  let done = false;
  promise.then(() => { done = true; });
  await vi.advanceTimersByTimeAsync(0);
  return done;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.head.innerHTML = "";
});

test("waits for the stylesheet itself, not for its preload", async () => {
  const { link, apply } = addLink();
  const ready = stylesheetReady();
  link.dispatchEvent(new Event("load"));
  expect(await settled(ready)).toBe(false);
  apply();
  link.dispatchEvent(new Event("load"));
  expect(await settled(ready)).toBe(true);
});

test("does not wait when the styles are there, or when there is nothing to wait for", async () => {
  addLink().apply();
  expect(await settled(stylesheetReady())).toBe(true);
  document.head.innerHTML = "";
  expect(await settled(stylesheetReady())).toBe(true);
});

// An unstyled app beats no app.
test("lets the app start when the stylesheet fails or never arrives", async () => {
  const failed = addLink();
  const ready = stylesheetReady();
  failed.link.dispatchEvent(new Event("error"));
  expect(await settled(ready)).toBe(true);

  addLink();
  const never = stylesheetReady();
  expect(await settled(never)).toBe(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await settled(never)).toBe(true);
});
