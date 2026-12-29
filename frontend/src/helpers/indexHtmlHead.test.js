import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// index.html is not built from anything -- it is hand-edited and shipped almost
// as written, so the only thing standing between it and a regression is a test
// that reads it. The rule for the font was measured: Lighthouse on mobile
// charged its stylesheet 798 ms of render-blocking time.
const head = readFileSync(
  fileURLToPath(new URL("../../index.html", import.meta.url)),
  "utf8"
).split("</head>")[0];

// A stylesheet inside <noscript> is inert for every browser that runs the app,
// so the rule is about the parsed path only.
const parsedHead = head.replace(/<noscript>[\s\S]*?<\/noscript>/gi, "");

// Read the rel attribute itself rather than looking for the word anywhere in
// the tag: the swap handler this pattern needs carries the string
// `this.rel='stylesheet'`, and a looser match reads that as the thing it bans.
const linkTags = [...parsedHead.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
const relOf = (tag) => {
  const match = tag.match(/\srel=["']([^"']+)["']/i);
  return match ? match[1].toLowerCase() : "";
};

describe("the font stylesheet", () => {
  it("is not a render-blocking stylesheet link", () => {
    const blocking = linkTags.filter(
      (tag) => relOf(tag) === "stylesheet" && tag.includes("fonts.googleapis.com")
    );

    expect(blocking).toEqual([]);
  });

  it("is still fetched, as a preloaded stylesheet rather than dropped", () => {
    expect(head).toMatch(/<link[^>]*rel=["']preload["'][^>]*as=["']style["']/i);
    expect(head).toMatch(/fonts\.googleapis\.com\/css2\?family=Inter/);
  });

  it("keeps display=swap, so text is readable before the font arrives", () => {
    expect(head).toMatch(/family=Inter[^"']*display=swap/);
  });

  it("still loads for a visitor with no JavaScript", () => {
    expect(head).toMatch(/<noscript>[\s\S]*fonts\.googleapis\.com[\s\S]*<\/noscript>/i);
  });

  it("keeps the preconnects that make the font request cheap", () => {
    expect(head).toMatch(/<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com"/);
    expect(head).toMatch(/<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com"/);
  });
});

// Whether Google may count a visitor is known only to the app, see
// helpers/analytics.js. A tag here would start before anybody was asked.
describe("Google Analytics", () => {
  it("is nowhere in the page itself", () => {
    expect(head).not.toMatch(/googletagmanager|google-analytics|gtag|dataLayer/i);
  });
});
