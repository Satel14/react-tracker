import { describe, expect, it } from "vitest";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { contentPolicy } from "./contentPolicy";
import { PRODUCTION_API_URL } from "../api/apiBase";

const page = (inside) => `<!doctype html><head>${inside}</head><body></body>`;
const build = (over = {}) => contentPolicy({
  pages: [page("<script>alert('Hello, world.');</script>")],
  code: "",
  apiUrl: PRODUCTION_API_URL,
  ...over,
});
const directive = (policy, name) => policy.split("; ").find((part) => part.startsWith(`${name} `))?.split(" ").slice(1);

describe("the content policy", () => {
  // The value the CSP specification gives for this very script.
  it("allows an inline script by its hash", () => {
    expect(directive(build(), "script-src")).toContain("'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='");
  });

  it("follows every page and every change of a script", () => {
    const hashes = (pages) => directive(build({ pages }), "script-src").filter((source) => source.startsWith("'sha256"));
    const [one] = hashes([page("<script>a()</script>")]);
    const two = hashes([page("<script>a()</script>"), page("<script>a()</script><script>b()</script>")]);
    expect(two).toHaveLength(2);
    expect(two[0]).toBe(one);
    expect(hashes([page("<script>a( )</script>")])).not.toContain(one);
  });

  // The parser hands scripts over with plain line ends, whatever the file had.
  it("hashes what the browser sees, not what the file holds", () => {
    const script = (end) => build({ pages: [page(`<script>a();${end}b();</script>`)] });
    expect(script("\r\n")).toBe(script("\n"));
    const attribute = (value) => directive(build({ pages: [page(`<script>a()</script><link onload="${value}">`)] }), "script-src");
    expect(attribute("this.rel=&#39;x&#39;")).toEqual(attribute("this.rel='x'"));
  });

  it("allows the handlers in the pages, and only then handlers at all", () => {
    expect(build()).not.toContain("unsafe-hashes");
    const policy = build({ pages: [page("<script>a()</script><link onload=\"this.rel='stylesheet'\">")] });
    expect(directive(policy, "script-src")).toContain("'unsafe-hashes'");
    expect(directive(policy, "script-src").filter((source) => source.startsWith("'sha256"))).toHaveLength(2);
  });

  it("leaves data blocks and files alone", () => {
    const more = page(`<script>alert('Hello, world.');</script><script type="application/ld+json">{}</script>
      <script type="application/json" id="x">{}</script><script type="module" src="/assets/a.js"></script>`);
    expect(build({ pages: [more] })).toBe(build());
  });

  it("refuses pages in which it finds no script, because that means it cannot read them", () => {
    expect(() => build({ pages: [page("")] })).toThrow(/no inline script/);
  });

  it("keeps the site out of other sites' frames and starts from nothing", () => {
    const policy = build();
    expect(directive(policy, "default-src")).toEqual(["'none'"]);
    expect(directive(policy, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(policy, "base-uri")).toEqual(["'none'"]);
    expect(directive(policy, "script-src")).not.toContain("'unsafe-inline'");
    expect(policy).not.toContain("'unsafe-eval'");
  });

  // A source that goes missing is blocked without an error anyone would see: the
  // statistics stop, a download does nothing. Checked per directive, because a
  // host that is allowed for pictures may still be blocked for scripts.
  it("allows everything the site cannot do without", () => {
    const needed = {
      "script-src": ["'self'", "https://www.googletagmanager.com/gtag/js", "https://static.cloudflareinsights.com"],
      "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      "font-src": ["https://fonts.gstatic.com"],
      // data: for pictures in the styles OBS users add, blob: for the PNG downloads.
      "img-src": ["'self'", "data:", "blob:", "https://*.steamstatic.com", "https://*.google-analytics.com", "https://www.googletagmanager.com"],
      "connect-src": [
        "'self'", "https://*.google-analytics.com", "https://*.analytics.google.com",
        "https://analytics.google.com", "https://www.googletagmanager.com", "https://cloudflareinsights.com",
      ],
      "manifest-src": ["'self'"],
    };
    const policy = build();
    for (const [name, sources] of Object.entries(needed)) {
      expect(directive(policy, name), name).toEqual(expect.arrayContaining(sources));
    }
  });

  it("talks to the API the build was made for", () => {
    expect(directive(build(), "connect-src")).toContain("https://api.pubgtracker.top");
    const other = directive(build({ apiUrl: "http://localhost:3003/api" }), "connect-src");
    expect(other).toContain("http://localhost:3003");
    expect(other).not.toContain("https://api.pubgtracker.top");
    expect(() => build({ apiUrl: "/api" })).not.toThrow();
  });

  it("allows an icon host only while the code still names it", () => {
    expect(build()).not.toContain("cdn.jsdelivr.net");
    expect(directive(build({ code: 'src="https://cdn.jsdelivr.net/npm/x.svg"' }), "img-src")).toContain("https://cdn.jsdelivr.net");
  });

  // Every rule in _headers is cut off after 2,000 characters.
  it("stays well inside one header line", () => {
    expect(build().length).toBeLessThan(1500);
  });
});

// A host that is missing from the policy fails without a word: the picture or
// the request is simply not there, and only on the real site.
describe("outside addresses in the code", () => {
  const SRC = fileURLToPath(new URL("..", import.meta.url));
  // Names and links. Nothing is loaded from any of these.
  const NOT_LOADED = [
    "www.pubgtracker.top", "schema.org", "www.w3.org", "www.sitemaps.org",
    "github.com", "send.monobank.ua", "developers.google.com",
  ];
  const sources = globSync("**/*.{js,jsx,scss}", { cwd: SRC })
    .filter((file) => !/\.test\.jsx?$/.test(file) && !file.endsWith("contentPolicy.js"))
    .map((file) => ({ file, text: readFileSync(join(SRC, file), "utf8") }));
  sources.push({ file: "index.html", text: readFileSync(join(SRC, "../index.html"), "utf8") });
  const code = sources.map(({ text }) => text).join("\n");

  it("are links, or hosts the policy lets the page load from", () => {
    const policy = build({ code });
    const unknown = sources.flatMap(({ file, text }) =>
      [...text.matchAll(/https?:\/\/([a-z0-9][a-z0-9.-]*\.[a-z]+)/g)]
        .map(([, host]) => host)
        .filter((host) => !NOT_LOADED.includes(host) && !policy.includes(`https://${host}`))
        .map((host) => `${file}: ${host}`));
    expect(
      unknown,
      "loaded from there? add the host to contentPolicy.js. Only linked to? add it to NOT_LOADED",
    ).toEqual([]);
  });
});
