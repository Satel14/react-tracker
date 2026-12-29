import React from "react";
import { act, render } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import ProfileAge from "./ProfileAge";
import en from "../../Language/en.json";
import ua from "../../Language/ua.json";

const MINUTE = 60 * 1000;
const NOW = 1_800_000_000_000;

const line = (props, language = "en") => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage(language);
  const { container, unmount } = render(<ProfileAge now={() => NOW} {...props} />);
  const text = container.textContent;
  unmount();
  return text;
};

afterEach(() => {
  setTranslations({});
  setDefaultLanguage("en");
});

test("says how old the numbers are and when they can change, in words that need no sums", () => {
  const cases = [
    [{ asOf: NOW - 12 * MINUTE, nextUpdateAt: NOW + 18 * MINUTE }, "Updated 12 minutes ago. New numbers in 18 minutes."],
    [{ asOf: NOW - 5000, nextUpdateAt: NOW + 30 * MINUTE }, "Updated just now. New numbers in 30 minutes."],
    // Rounded up: "in 0 minutes" is not an answer.
    [{ asOf: NOW - 29.5 * MINUTE, nextUpdateAt: NOW + 20_000 }, "Updated 30 minutes ago. New numbers in 1 minute."],
    [{ asOf: NOW - 35 * MINUTE, nextUpdateAt: NOW - 5 * MINUTE }, "Updated 35 minutes ago. Press Update for new numbers."],
    [{ asOf: NOW - 3 * 60 * MINUTE, nextUpdateAt: NOW - 150 * MINUTE }, "Updated 3 hours ago. Press Update for new numbers."],
    [{ asOf: NOW - 12 * MINUTE }, "Updated 12 minutes ago."],
  ];
  for (const [props, text] of cases) expect(line(props), text).toBe(text);
});

test("an older copy is called that, with the reason and the time to try again", () => {
  const older = { asOf: NOW - 40 * MINUTE, stale: true };
  const sentence = "These are older numbers, from 40 minutes ago: PUBG did not answer just now.";
  expect(line({ ...older, nextUpdateAt: NOW + 2 * MINUTE })).toBe(`${sentence} Try again in 2 minutes.`);
  expect(line({ ...older, nextUpdateAt: NOW + 15_000 })).toBe(`${sentence} Try again in 1 minute.`);
  // Not every failure makes the server wait.
  expect(line({ ...older, nextUpdateAt: NOW - 1000 })).toBe(`${sentence} Press Update to try again.`);
  expect(line(older)).toBe(sentence);
});

// Update pressed in a pause right after the page opened: the copy is a repeat,
// but nobody would call numbers of this minute old.
test("a repeat of what came this minute is not called old", () => {
  expect(line({ asOf: NOW - 20_000, nextUpdateAt: NOW + 15_000, stale: true })).toBe("Updated just now. New numbers in 1 minute.");
});

test("an answer without a time gets no line", () => {
  for (const asOf of [undefined, null, 0, "yesterday", NaN]) expect(line({ asOf, stale: true }), String(asOf)).toBe("");
});

// The times come from the server's clock, the present from the visitor's.
test("a visitor's clock that is off does not promise impossible times", () => {
  const behind = { asOf: NOW + 60 * MINUTE, nextUpdateAt: NOW + 90 * MINUTE };
  expect(line(behind)).toBe("Updated just now. New numbers in 30 minutes.");
});

test("is written in Ukrainian as well", () => {
  expect(line({ asOf: NOW - 12 * MINUTE, nextUpdateAt: NOW + 18 * MINUTE }, "ua")).toBe(
    "Оновлено 12 хвилин тому. Нові числа — через 18 хвилин."
  );
  expect(line({ asOf: NOW - 1000, nextUpdateAt: NOW + 30 * MINUTE }, "ua")).toBe(
    "Оновлено щойно. Нові числа — через 30 хвилин."
  );
  expect(line({ asOf: NOW - 35 * MINUTE, nextUpdateAt: NOW - 1 }, "ua")).toBe(
    "Оновлено 35 хвилин тому. Натисніть «Оновити», щоб отримати нові числа."
  );
  const older = { asOf: NOW - 40 * MINUTE, stale: true };
  const sentence = "Це давніші числа, оновлені 40 хвилин тому: щойно PUBG не відповів.";
  expect(line({ ...older, nextUpdateAt: NOW + 2 * MINUTE }, "ua")).toBe(`${sentence} Спробуйте ще раз через 2 хвилини.`);
  expect(line({ ...older, nextUpdateAt: NOW - 1000 }, "ua")).toBe(`${sentence} Натисніть «Оновити», щоб спробувати ще раз.`);
});

test("the words follow the clock while the page stays open", () => {
  vi.useFakeTimers();
  try {
    let at = NOW;
    setTranslations({ en, ua });
    setLanguage("en");
    const { container, unmount } = render(
      <ProfileAge now={() => at} asOf={NOW - 12 * MINUTE} nextUpdateAt={NOW + 18 * MINUTE} />
    );
    at = NOW + 20 * MINUTE;
    act(() => { vi.advanceTimersByTime(MINUTE); });
    expect(container.textContent).toBe("Updated 32 minutes ago. Press Update for new numbers.");
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
