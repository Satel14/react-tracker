import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const build = (file) => fileURLToPath(new URL(`./build/${file}`, import.meta.url));

// Skipped without a build and required in CI, like vite.criticalCss.test.js.
const maybe = existsSync(build("index.html")) || process.env.REQUIRE_BUILD ? it : it.skip;

const sourcesOf = (file) => {
  const map = build(`${file}.map`);
  // The bundler's own runtime comes without one.
  return existsSync(map) ? JSON.parse(readFileSync(map, "utf8")).sources : [];
};

const firstLoad = () => {
  const html = readFileSync(build("index.html"), "utf8");
  return [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map(([, file]) => {
    const sources = sourcesOf(file);
    return {
      file,
      site: sources.filter((source) => source.startsWith("../../src/")).length,
      libraries: sources.filter((source) => source.includes("node_modules/")).length,
      charts: sources.filter((source) => source.includes("node_modules/recharts/")).length,
    };
  });
};

describe("files of the first page load", () => {
  // A deploy renames every file whose content changed, and the nightly census is
  // a deploy. Mixed with the site's code, the libraries would be renamed too and
  // every returning visitor would download them again.
  maybe("keep the libraries apart from the site's own code", () => {
    const files = firstLoad();
    expect(files.some((f) => f.site) && files.some((f) => f.libraries), "found no code to judge").toBe(true);
    expect(files.filter((f) => f.site && f.libraries), "both in one file; is build/ older than the code?").toEqual([]);
  });

  // recharts is the biggest of the libraries that only a later page needs.
  maybe("leave the charts to the tab that draws them", () => {
    expect(firstLoad().filter((f) => f.charts)).toEqual([]);
  });
});
