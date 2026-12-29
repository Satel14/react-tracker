import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// index.html is not built from anything -- it is hand-edited and shipped almost
// as written, so the only thing standing between it and a regression is a test
// that reads it. The analytics library is 165 KB competing for a throttled
// connection during the critical window.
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

describe("the analytics library", () => {
  it("is not fetched by a tag the parser finds", () => {
    expect(head).not.toMatch(/<script[^>]*src=["'][^"']*googletagmanager\.com/i);
  });

  // The inline snippet only pushes onto an array, so a pageview recorded before
  // the library arrives is queued and replayed when it does. Removing it would
  // lose the pageview outright, which is the opposite of the point.
  it("still queues the pageview from an inline snippet", () => {
    expect(head).toMatch(/window\.dataLayer = window\.dataLayer \|\| \[\]/);
    expect(head).toMatch(/gtag\('config', 'G-45MK19MZZS'\)/);
  });

  it("is loaded once the page has finished, not during it", () => {
    expect(head).toMatch(/addEventListener\(["']load["']/);
    expect(head).toMatch(/googletagmanager\.com\/gtag\/js\?id=G-45MK19MZZS/);
  });
});
