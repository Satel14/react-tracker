import { describe, expect, it } from "vitest";
import { codePreloadScript, ownChunks } from "./codePreload";

const FILES = {
  player: ["assets/PlayerPage-a1.js", "assets/tabs-b2.js"],
  ukrainian: ["assets/ua-c3.js"],
};

// Runs the text the page ships, with the browser names it uses handed in.
const run = (pathname, { lang = null, visit = null, storage } = {}) => {
  const links = [];
  const document = {
    createElement: (tag) => ({ tag }),
    head: { appendChild: (link) => links.push(link) },
  };
  const localStorage = storage ?? { getItem: (key) => (key === "lang" ? lang : null) };
  const sessionStorage = { getItem: (key) => (key === "visitLanguage" ? visit : null) };
  new Function("location", "document", "localStorage", "sessionStorage", codePreloadScript(FILES))({ pathname }, document, localStorage, sessionStorage);
  return links;
};

const hrefs = (links) => links.map((link) => link.href);

describe("the inline code preload", () => {
  it("asks for the player page's code on a direct visit", () => {
    const links = run("/player/steam/shroud");
    expect(hrefs(links)).toEqual(["/assets/PlayerPage-a1.js", "/assets/tabs-b2.js"]);
    // The same shape Vite gives its own preloads, or the browser fetches twice.
    expect(links[0]).toMatchObject({ tag: "link", rel: "modulepreload", crossOrigin: "" });
  });

  it("asks for the Ukrainian words on a Ukrainian page and for a visitor who chose them", () => {
    expect(hrefs(run("/ua/ranks"))).toEqual(["/assets/ua-c3.js"]);
    expect(hrefs(run("/help", { lang: "ua" }))).toEqual(["/assets/ua-c3.js"]);
    expect(hrefs(run("/player/steam/shroud", { lang: "ua" }))).toHaveLength(3);
    expect(hrefs(run("/help", { visit: "ua" })), "read in Ukrainian before the reload").toEqual(["/assets/ua-c3.js"]);
    expect(hrefs(run("/help", { lang: "en", visit: "ua" }))).toEqual([]);
  });

  it("asks for nothing anywhere else", () => {
    for (const path of ["/", "/ranks", "/player", "/match/steam/x/replay"]) {
      expect(run(path, { lang: "en" }), path).toEqual([]);
    }
  });

  it("survives a browser that refuses storage", () => {
    const denied = { getItem: () => { throw new Error("denied"); } };
    expect(hrefs(run("/player/steam/shroud", { storage: denied }))).toEqual(["/assets/PlayerPage-a1.js", "/assets/tabs-b2.js"]);
  });
});

describe("which files a page brings with it", () => {
  const chunk = (fileName, imports = [], facadeModuleId = null) => ({ type: "chunk", fileName, imports, facadeModuleId });
  const bundle = Object.fromEntries(
    [
      chunk("index.js", ["react.js"], "E:\\site\\index.html"),
      chunk("react.js"),
      chunk("PlayerPage.js", ["index.js", "react.js", "tabs.js"], "E:\\site\\src\\pages\\PlayerPage.jsx"),
      chunk("tabs.js", ["react.js", "motion.js"]),
      chunk("motion.js"),
      { type: "asset", fileName: "index.css" },
    ].map((item) => [item.fileName, item]),
  );

  it("follows its imports and leaves out what the first bundle already loads", () => {
    expect(ownChunks(bundle, bundle["index.js"], "/src/pages/PlayerPage.jsx")).toEqual(["PlayerPage.js", "tabs.js", "motion.js"]);
  });

  // Losing the preload looks exactly like a page that is merely slow.
  it("stops the build when the page has no file of its own any more", () => {
    expect(() => ownChunks(bundle, bundle["index.js"], "/src/pages/Gone.jsx")).toThrow(/Gone\.jsx/);
  });
});
