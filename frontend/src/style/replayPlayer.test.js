import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compileString } from "sass";

// Rules of the replay player that decide what works and not how it looks. jsdom has
// no cascade, so they are read off the compiled stylesheet.
const url = new URL("./style.scss", import.meta.url);
const css = compileString(readFileSync(fileURLToPath(url), "utf8"), { url, silenceDeprecations: ["import"] }).css;

// Every declaration block whose selector list contains exactly this selector, joined.
const rule = (selector) => {
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, list]) => list.split(",").map((one) => one.trim().replace(/\s+/g, " ")).includes(selector))
    .map(([, , body]) => body);
  if (found.length === 0) throw new Error(`no rule for ${selector}`);
  return found.join("\n");
};

describe("the replay player's stylesheet", () => {
  it.each([".replay-stage", ".map-stage"])("%s leaves one finger to the page until it is zoomed in", (stage) => {
    expect(rule(stage)).toMatch(/touch-action: pan-y;/);
    expect(rule(`${stage}[data-zoomed]`)).toMatch(/touch-action: none;/);
  });
});
