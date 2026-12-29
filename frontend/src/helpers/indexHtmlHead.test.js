import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// index.html is not built from anything -- it is hand-edited and shipped almost
// as written, so the only thing standing between it and a regression is a test
// that reads it.
const head = readFileSync(
  fileURLToPath(new URL("../../index.html", import.meta.url)),
  "utf8"
).split("</head>")[0];

// A stylesheet inside <noscript> is inert for every browser that runs the app,
// so the rule is about the parsed path only.
const parsedHead = head.replace(/<noscript>[\s\S]*?<\/noscript>/gi, "");

// The rel attribute itself: a handler can carry `this.rel='stylesheet'` and is
// not what the rule bans.
const linkTags = [...parsedHead.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
const relOf = (tag) => {
  const match = tag.match(/\srel=["']([^"']+)["']/i);
  return match ? match[1].toLowerCase() : "";
};

// A stylesheet from another origin held the first paint for 798 ms once.
it("asks for no stylesheet before the first paint", () => {
  expect(linkTags.filter((tag) => relOf(tag) === "stylesheet")).toEqual([]);
});

// Whether Google may count a visitor is known only to the app, see
// helpers/analytics.js. A tag here would start before anybody was asked.
describe("Google Analytics", () => {
  it("is nowhere in the page itself", () => {
    expect(head).not.toMatch(/googletagmanager|google-analytics|gtag|dataLayer/i);
  });
});
