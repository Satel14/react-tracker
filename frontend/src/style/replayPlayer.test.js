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

const token = (name) => {
  const hex = css.match(new RegExp(`${name}: #([0-9a-f]{6});`, "i"))[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
};
const over = (top, share, under) => top.map((v, i) => v * share + under[i] * (1 - share));
const luminance = (colour) => {
  const [r, g, b] = colour.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("the replay player's stylesheet", () => {
  it.each([".replay-stage", ".map-stage"])("%s leaves one finger to the page until it is zoomed in", (stage) => {
    expect(rule(stage)).toMatch(/touch-action: pan-y;/);
    expect(rule(`${stage}[data-zoomed]`)).toMatch(/touch-action: none;/);
  });

  it("keeps the controls in view on wide and on sideways screens", () => {
    const block = css.match(/@media \(min-width: 761px\), \(orientation: landscape\) \{\s*\.match-replay__controls \{([^}]*)\}/);
    expect(block?.[1]).toMatch(/position: sticky;\s*bottom: 0;/);
  });

  it("hides the squad card and the older feed lines on a small map, but not in fullscreen", () => {
    const small = css.match(/@media \(max-width: 760px\) \{\s*\.replay-stage::before[\s\S]*?\n\}/)?.[0];
    const hidden = small?.match(/([^{}]+)\{\s*display: none;/)?.[1].replace(/\s+/g, " ").trim();
    const outside = ".match-replay__layout:not(:fullscreen)";
    expect(hidden).toBe(`${outside} .replay-overlay__team, ${outside} .replay-feed__line:nth-child(n+3)`);
  });

  it("keeps the layers panel inside a phone, and scrolls it on a low screen", () => {
    expect(rule(".match-replay__layers-pop")).toMatch(/max-width: min\(320px, 100vw - 72px\);\s*max-height: 60vh;\s*overflow-y: auto;/);
  });

  it("outranks antd's own hover colours, and shows a pressed Follow as pressed", () => {
    const button = ".match-replay__controls .ant-btn";
    const hover = ":not(:disabled):not(.ant-btn-disabled):hover";
    expect(rule(`${button}${hover}`)).toMatch(/background: color-mix/);
    expect(rule(`${button}[aria-pressed=true]`)).toMatch(/background: var\(--accent\);/);
    expect(rule(`${button}[aria-pressed=true]${hover}`)).toMatch(/background: var\(--accent\);/);
  });

  it("colours the roster's profile links with more weight than .profile-link has", () => {
    expect(rule(".replay-roster__profile.profile-link")).toMatch(/color: var\(--text-muted\);/);
    expect(rule(".replay-roster__profile.profile-link:hover")).toMatch(/color: var\(--text\);/);
  });

  it("dims a dead row by colour, so that a wiped team is not dimmed twice", () => {
    expect(rule(".replay-roster__row.is-dead")).toMatch(/color: var\(--text-muted\);/);
    expect(rule(".replay-roster__row.is-dead")).not.toMatch(/opacity/);
    expect(rule(".replay-roster__state")).toMatch(/color: var\(--text-muted\);/);
  });

  it("keeps the dead rows of a wiped team readable, the chosen one on its tint too", () => {
    const tinted = (selector, under) => {
      const [, name, percent] = rule(selector).match(/background: color-mix\(in srgb, var\((--\w+)\) (\d+)%, transparent\)/);
      return over(token(name), percent / 100, under);
    };
    const roster = token("--surface");
    const card = tinted(".replay-roster__team", roster);
    const chosen = tinted(".replay-roster__row.is-selected", card);
    const faded = Number(rule(".replay-roster__team.is-wiped").match(/opacity: ([\d.]+)/)[1]);
    const ratio = (selector, back) => {
      const text = token(rule(selector).match(/(?<!-)color: var\((--[\w-]+)\)/)[1]);
      return contrast(over(text, faded, roster), over(back, faded, roster));
    };
    expect(ratio(".replay-roster__row.is-dead", card)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(".replay-roster__row.is-dead.is-selected", chosen)).toBeGreaterThanOrEqual(4.5);
    // The state word has a colour of its own.
    expect(rule(".replay-roster__row.is-dead.is-selected .replay-roster__state")).toMatch(/color: inherit;/);
  });
});
