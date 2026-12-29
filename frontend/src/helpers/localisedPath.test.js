import { afterEach, describe, expect, it } from "vitest";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import { localisedPath } from "./localisedPath";
import { ROUTE_META } from "./routeMeta";

const speak = (language) => {
  setTranslations({ en: {}, ua: {} });
  setDefaultLanguage("en");
  setLanguage(language);
};
afterEach(() => speak("en"));

describe("where a link goes for the language on screen", () => {
  it("opens the Ukrainian twin for a Ukrainian reader", () => {
    speak("ua");
    expect(localisedPath("/ranks")).toBe("/ua/ranks");
    expect(localisedPath("/rank-points")).toBe("/ua/rank-points");
  });

  it("opens the page itself when it has no twin, or in English", () => {
    speak("ua");
    expect(localisedPath("/leaderboards")).toBe("/leaderboards");
    speak("en");
    expect(localisedPath("/ranks")).toBe("/ranks");
  });

  // An article's own address says which language it is in, whatever the menu
  // was set to a moment ago.
  it("lets the address it is on decide", () => {
    speak("en");
    expect(localisedPath("/rank-points", "/ua/ranks")).toBe("/ua/rank-points");
    speak("ua");
    expect(localisedPath("/rank-points", "/ranks")).toBe("/rank-points");
    expect(localisedPath("/rank-points", "/help")).toBe("/ua/rank-points");
  });

  // navigationTargets.test.js takes this helper's word for it.
  it("never returns anything but a path written in the route table", () => {
    for (const language of ["en", "ua"]) {
      speak(language);
      for (const { path } of ROUTE_META) {
        expect(ROUTE_META.map((route) => route.path)).toContain(localisedPath(path));
      }
    }
  });
});
