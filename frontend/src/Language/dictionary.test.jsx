import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let dictionary;
let lang;

beforeEach(async () => {
  vi.resetModules();
  vi.doUnmock("./ua.json");
  localStorage.clear();
  document.documentElement.lang = "en";
  dictionary = await import("./dictionary");
  lang = await import("react-switch-lang");
});

describe("the dictionaries", () => {
  it("has English at once and downloads Ukrainian when it is asked for", async () => {
    expect(dictionary.isReady("en")).toBe(true);
    expect(dictionary.isReady("ua")).toBe(false);

    await dictionary.openLanguage("ua");
    expect(dictionary.isReady("ua")).toBe(true);
    expect(lang.getLanguage()).toBe("ua");
    expect(lang.t("menu.help")).toBe("Допомога");
  });

  it("declares the page's language along with the text", async () => {
    await dictionary.openLanguage("ua");
    expect(document.documentElement.lang).toBe("uk");
    await dictionary.openLanguage("en");
    expect(document.documentElement.lang).toBe("en");
  });

  // English is in the app itself, so a lost connection costs the translation
  // and not the page.
  it("stays in English when the download fails, and can try again", async () => {
    vi.resetModules();
    vi.doMock("./ua.json", () => {
      throw new Error("offline");
    });
    dictionary = await import("./dictionary");
    lang = await import("react-switch-lang");
    // What the static file of a Ukrainian page says.
    document.documentElement.lang = "uk";

    await dictionary.openLanguage("ua");
    expect(dictionary.isReady("ua")).toBe(true);
    expect(lang.getLanguage()).toBe("en");
    expect(document.documentElement.lang).toBe("en");

    vi.doMock("./ua.json", () => ({ default: { menu: { help: "Допомога" } } }));
    await dictionary.openLanguage("ua");
    expect(lang.t("menu.help")).toBe("Допомога");
  });
});

describe("a download that hangs", () => {
  afterEach(() => vi.useRealTimers());

  it("does not keep the page waiting", async () => {
    vi.resetModules();
    vi.doMock("./ua.json", () => new Promise(() => {}));
    dictionary = await import("./dictionary");
    lang = await import("react-switch-lang");
    vi.useFakeTimers();

    const opened = dictionary.openLanguage("ua");
    await vi.advanceTimersByTimeAsync(1000);
    expect(dictionary.isReady("ua")).toBe(false);
    await vi.advanceTimersByTimeAsync(9000);
    await opened;
    expect(dictionary.isReady("ua")).toBe(true);
    expect(lang.getLanguage()).toBe("en");
  });
});

describe("the language of an address", () => {
  it("follows the address, then the saved choice, then the page before", async () => {
    expect(dictionary.languageAt("/ua/ranks")).toBe("ua");
    expect(dictionary.languageAt("/help")).toBe("en");

    await dictionary.openLanguage("ua");
    expect(dictionary.languageAt("/help")).toBe("ua");
    expect(dictionary.languageAt("/ranks")).toBe("en");

    localStorage.setItem("lang", "en");
    expect(dictionary.languageAt("/help")).toBe("en");
  });
});
