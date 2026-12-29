import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const scss = readFileSync(here("./style.scss"), "utf8");
const faces = [...scss.matchAll(/@font-face\s*\{([^}]*)\}/g)]
  .map(([, body]) => body)
  .filter((body) => /font-family:\s*"Inter";/.test(body));
const files = faces.map((body) => /url\("([^"]+)"\)/.exec(body)?.[1]);

const covered = (code) => faces.some((body) =>
  [...body.matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/g)].some(([, from, to = from]) =>
    code >= parseInt(from, 16) && code <= parseInt(to, 16)));

const texts = (node) => Object.values(node).flatMap((value) => (typeof value === "object" ? texts(value) : [value]));

// Fetched from another company, the font told it the address of every visitor.
describe("the site's font", () => {
  it("is served by the site itself", () => {
    expect(files).toHaveLength(4);
    for (const file of files) {
      expect(file).toMatch(/^\.\.\/assets\/fonts\/[\w-]+\.woff2$/);
      expect(readFileSync(here(file)).subarray(0, 4).toString("latin1"), file).toBe("wOF2");
    }
    const page = readFileSync(here("../../index.html"), "utf8");
    expect(scss + page).not.toMatch(/fonts\.(?:googleapis|gstatic)\.com/);
  });

  it("comes with its licence, as the licence asks", () => {
    expect(existsSync(here("../assets/fonts/OFL.txt"))).toBe(true);
  });

  it("lets text show before it has arrived, in every weight the site uses", () => {
    for (const body of faces) {
      expect(body).toMatch(/font-display:\s*swap;/);
      expect(body).toMatch(/font-weight:\s*300 700;/);
    }
  });

  // A letter outside every range is drawn in another font, in mid-word.
  it("has every letter of both dictionaries", () => {
    const letters = new Set([...texts(en), ...texts(ua)].join("").match(/[\p{L}\p{N}]/gu));
    expect(letters.size).toBeGreaterThan(100);
    expect([...letters].filter((letter) => !covered(letter.codePointAt(0)))).toEqual([]);
  });
});
