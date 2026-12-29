import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const scss = readFileSync(fileURLToPath(new URL("./style.scss", import.meta.url)), "utf8");

const block = (selector) => {
  const start = scss.indexOf(selector);
  if (start === -1) throw new Error(`no ${selector} in style.scss`);
  let depth = 0;
  for (let i = scss.indexOf("{", start); i < scss.length; i += 1) {
    if (scss[i] === "{") depth += 1;
    else if (scss[i] === "}" && (depth -= 1) === 0) return scss.slice(start, i + 1);
  }
  throw new Error(`unbalanced braces after ${selector}`);
};

// antd moves a strip that does not fit with a transform. With native scrolling
// on top both moved at once: two swipes left no tab on a phone's screen, and a
// swipe back from a far tab went to the previous page. jsdom sees none of it.
describe("the profile's tab strip", () => {
  const strip = block("      .player-tabs {");

  it("is moved by antd alone", () => {
    expect(strip).toContain(".ant-tabs-nav-wrap");
    expect(strip).not.toMatch(/overflow-x\s*:\s*(auto|scroll)/);
    expect(strip).toMatch(/touch-action\s*:\s*pan-y/);
  });

  it("shows the button that lists the tabs which do not fit", () => {
    expect(strip).not.toMatch(/\.ant-tabs-nav-operations\s*\{[^}]*display\s*:\s*none/);
    expect(strip).toMatch(/\.ant-tabs-nav-more\s*\{\s*color\s*:\s*var\(--text/);
  });
});
