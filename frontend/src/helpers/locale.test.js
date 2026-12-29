import { afterEach, expect, it } from "vitest";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import { getCurrentLocale, localUnits } from "./locale";

afterEach(() => setDefaultLanguage("en"));

// A reader who arrived on /ua/ranks saved nothing, and still reads dates and
// numbers beside Ukrainian text.
it("formats for the language on screen, not for a saved choice", () => {
  setTranslations({ en: {}, ua: {} });
  setDefaultLanguage("en");
  expect(getCurrentLocale()).toBe("en-US");
  setLanguage("ua");
  expect(getCurrentLocale()).toBe("uk-UA");
});

it("writes the units of the server's texts in the language on screen", () => {
  setTranslations({ en: {}, ua: {} });
  setDefaultLanguage("en");
  const TEXTS = ["562h", "1h 5m", "28m 10s", "7s", "707m", "749.6 km", "0 m"];
  expect(TEXTS.map(localUnits)).toEqual(TEXTS);
  setLanguage("ua");
  expect(TEXTS.map((text) => localUnits(text).replaceAll("\u00a0", " "))).toEqual(
    ["562 год", "1 год 5 хв", "28 хв 10 с", "7 с", "707 м", "749.6 км", "0 м"],
  );
});

it("leaves everything that is not a number with a unit alone", () => {
  setTranslations({ en: {}, ua: {} });
  setDefaultLanguage("en");
  setLanguage("ua");
  for (const text of ["—", "-", "", "N/A", "2 723", "7,5%", "28:10", "M416", "5mm", "#3 / 98"]) expect(localUnits(text)).toBe(text);
});
