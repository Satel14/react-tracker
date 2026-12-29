import { afterEach, expect, it } from "vitest";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import { getCurrentLocale } from "./locale";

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
