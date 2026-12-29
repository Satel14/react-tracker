import { describe, it, expect } from "vitest";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import { localNumber, statNumber, statDisplay } from "./playerStats";

describe("statNumber", () => {
  it("returns the finite numeric value, including 0", () => {
    expect(statNumber({ kd: { value: 2.5 } }, "kd")).toBe(2.5);
    expect(statNumber({ kd: { value: 0 } }, "kd")).toBe(0);
    expect(statNumber({ kd: { value: "3.1" } }, "kd")).toBe(3.1);
  });
  it("returns null for missing/non-finite values", () => {
    expect(statNumber({}, "kd")).toBeNull();
    expect(statNumber(null, "kd")).toBeNull();
    expect(statNumber({ kd: { value: "x" } }, "kd")).toBeNull();
    expect(statNumber({ kd: {} }, "kd")).toBeNull();
  });
  it("returns null for a deliberately unknown stat instead of a fake zero", () => {
    expect(statNumber({ heals: { displayValue: "—", value: null } }, "heals")).toBeNull();
    expect(statNumber({ heals: { displayValue: "—", value: "" } }, "heals")).toBeNull();
  });
});

describe("localNumber", () => {
  it("writes the server's number the way the reader's language does", () => {
    const ua = (text) => localNumber(text, "uk-UA").replaceAll("\u00a0", " ");
    expect(["2,723", "7.5%", "2.60", "1,727 km", "1,234,567.8 m", "0", "-12.5"].map(ua)).toEqual(
      ["2 723", "7,5%", "2,60", "1 727 km", "1 234 567,8 m", "0", "-12,5"],
    );
    // Distances come without the comma.
    expect(["2749.6 km", "14838"].map(ua)).toEqual(["2 749,6 km", "14 838"]);
    expect(["2,723", "7.5%", "2.60"].map((text) => localNumber(text, "en-US"))).toEqual(["2,723", "7.5%", "2.60"]);
  });
  it("leaves what is not a plain number alone", () => {
    for (const text of ["—", "-", "N/A", "", "28m 10s", "1:23", "3.6.1"]) expect(localNumber(text, "uk-UA")).toBe(text);
  });
});

describe("statDisplay", () => {
  it("returns the displayValue when present", () => {
    expect(statDisplay({ kd: { displayValue: "2.50" } }, "kd", "0")).toBe("2.50");
  });
  it("returns the caller's fallback when missing", () => {
    expect(statDisplay({}, "kd", "0")).toBe("0");
    expect(statDisplay({}, "kd", "-")).toBe("-");
    expect(statDisplay(null, "kd", "-")).toBe("-");
  });
  it("gives number and unit in the language on screen", () => {
    setTranslations({ en: {}, ua: {} });
    setDefaultLanguage("en");
    const stats = { timePlayed: { displayValue: "562h" }, distanceSwum: { displayValue: "2749.6 km" }, longestKill: { displayValue: "707m" } };
    const shown = () => Object.keys(stats).map((key) => statDisplay(stats, key).replaceAll("\u00a0", " "));
    expect(shown()).toEqual(["562h", "2,749.6 km", "707m"]);
    setLanguage("ua");
    expect(shown()).toEqual(["562 год", "2 749,6 км", "707 м"]);
    setDefaultLanguage("en");
  });
  it("lets an em dash through instead of the numeric fallback", () => {
    expect(statDisplay({ heals: { displayValue: "—", value: null } }, "heals", "0")).toBe("—");
    expect(statDisplay({ headshotRate: { displayValue: "—", value: null } }, "headshotRate", "0%")).toBe("—");
  });
});
