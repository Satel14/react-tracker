import { describe, it, expect } from "vitest";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(join(SRC, file), "utf8");
const scss = read("style/style.scss").replace(/\r\n/g, "\n");
const sources = globSync("**/*.{js,jsx}", { cwd: SRC }).filter((file) => !/\.test\.jsx?$/.test(file));

describe("content that fades in", () => {
  it("is shown at once to a visitor who asked for less motion", () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(scss)[1];
    // Without the delay it would still stay invisible for as long as it waits.
    expect(reduced).toMatch(/animation-duration:\s*0\.01ms !important/);
    expect(reduced).toMatch(/animation-delay:\s*0s !important/);
  });

  // An animation that stays in effect after its end keeps the text in a layer of
  // its own, where Chrome on Windows draws it less sharp.
  it("lets go of the content when it is over", () => {
    const [, block] = /^\.fade-in \{([\s\S]*?)^\}/m.exec(scss);
    expect(block).toMatch(/animation:[^;]*\bfadeIn\b[^;]*\bbackwards;/);
    expect(block).not.toMatch(/\b(both|forwards)\b/);
  });

  it("is used, and defined once", () => {
    expect(scss.match(/^\.fade-in \{/gm)).toHaveLength(1);
    expect(sources.filter((file) => /fade-in/.test(read(file))).length).toBeGreaterThan(2);
  });

  // The root no longer loads that library's features, so an <m.div> somewhere
  // would keep its starting opacity of 0 and never appear.
  it("does not come from framer-motion any more", () => {
    expect(sources.filter((file) => /["']framer-motion["']/.test(read(file)))).toEqual([]);
  });
});
