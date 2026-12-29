import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { onRequest } from "./_middleware.js";
import { SITE_ORIGIN, routeMetaFor } from "../src/helpers/routeMeta.js";
import { MAY_COUNT_UNASKED, MUST_ASK } from "../src/helpers/consentRule.js";
import { renderHead } from "../src/helpers/renderHead.js";
import { prerenderBody } from "../src/helpers/prerenderBody.jsx";

// The first test this Function has ever had, and it can only cover the paths
// that return before HTMLRewriter is reached: that global exists in the Workers
// runtime and nowhere else. That is not much of a limitation for what is being
// pinned here -- the host check has to come first precisely so that nothing
// else runs for an aliased request.
const refuseNext = () => {
  throw new Error("next() must not be called");
};

const html = (body = "ok") =>
  new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

const call = (url, next = refuseNext, country = undefined) =>
  onRequest({ request: Object.assign(new Request(url), { cf: { country } }), next });

describe("the production Pages alias", () => {
  // It serves this same build byte for byte, and Cloudflare adds
  // x-robots-tag: noindex to *preview* aliases only -- not to this one. Until
  // this redirect, one cross-domain canonical tag was the only thing standing
  // between a complete duplicate of the site and the search results.
  it("sends the site's own address instead of serving a copy", async () => {
    const response = await call("https://react-tracker.pages.dev/ranks");
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(`${SITE_ORIGIN}/ranks`);
  });

  it("keeps the path and the query string", async () => {
    const response = await call("https://react-tracker.pages.dev/player/steam/shroud?tab=matches");
    expect(response.headers.get("location")).toBe(
      `${SITE_ORIGIN}/player/steam/shroud?tab=matches`,
    );
  });

  it("redirects the root", async () => {
    const response = await call("https://react-tracker.pages.dev/");
    expect(response.headers.get("location")).toBe(`${SITE_ORIGIN}/`);
  });

  // The point of doing it first: /player/... is the branch that rewrites a head,
  // and rewriting needs HTMLRewriter. If the host check ran after it, this test
  // would not redirect -- it would throw "HTMLRewriter is not defined".
  it("decides on the host before it looks at the path", async () => {
    const response = await call("https://react-tracker.pages.dev/match/steam/abc-123/replay");
    expect(response.status).toBe(301);
  });
});

// Pages answers a path with no file behind it using the single-page-app
// fallback -- index.html, at 200. For a page that is what makes deep links
// work; under /data/ it means a mistyped citation URL hands back a web page
// where a data file was promised, and says nothing is wrong.
describe("a data file that does not exist", () => {
  const json = () =>
    new Response('{"accounts":11029}', {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
    });

  it("is a 404, not the homepage", async () => {
    const response = await call("https://www.pubgtracker.top/data/tier-censuss.json", html);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("<html");
  });

  it("is not cached, so fixing the file fixes the URL", async () => {
    const response = await call("https://www.pubgtracker.top/data/nope.csv", html);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
  });

  it("leaves a data file that does exist exactly as the edge served it", async () => {
    const response = await call("https://www.pubgtracker.top/data/tier-census.json", json);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(await response.text()).toContain("11029");
  });

  // Not asserted here: that a path outside /data/ still gets the fallback with
  // a rewritten head. Anything that is not a data file and not a fixed route
  // continues into the head-rewriting branch, which needs HTMLRewriter, so the
  // only place that behaviour can be checked is a real deployment.
  //
  // The same fallback covers /assets/* and /images/*, and those stay excluded
  // from this Function on purpose: nineteen hashed files a page load is a
  // different order of traffic to a data file nobody requests.
});

describe("every other host", () => {
  // Branch previews are how a change is checked against a real Pages
  // deployment before it merges, and Cloudflare already marks them noindex.
  // Redirecting them to production would make that impossible.
  it("leaves a branch preview alone", async () => {
    const response = await call("https://feat-census-in-html.react-tracker.pages.dev/ranks", html);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
  });

  it("leaves the site itself alone", async () => {
    const response = await call("https://www.pubgtracker.top/ranks", html);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
  });

  // A fixed route's head was written and verified at build time, so the
  // Function hands the file back rather than reading it. Pinned here because
  // it is what makes the two assertions above cheap enough to make.
  it("hands a fixed route straight back, unread", async () => {
    let asked = 0;
    await call("https://www.pubgtracker.top/help", () => {
      asked += 1;
      return html();
    });
    expect(asked).toBe(1);
  });
});

// HTMLRewriter exists only in the Workers runtime. This stand-in applies the
// same handlers with a DOM, which is enough to read what the Function asks for;
// the streaming itself is only ever checked on a real Pages server.
class DomRewriter {
  handlers = [];

  on(selector, handler) {
    this.handlers.push([selector, handler]);
    return this;
  }

  transform(response) {
    const body = response.text().then((html) => {
      const dom = new JSDOM(html);
      for (const [selector, handler] of this.handlers) {
        for (const node of dom.window.document.querySelectorAll(selector)) {
          handler.element({
            setAttribute: (name, value) => node.setAttribute(name, value),
            setInnerContent: (content, options) => {
              if (options?.html) node.innerHTML = content;
              else node.textContent = content;
            },
            remove: () => node.remove(),
          });
        }
      }
      return new TextEncoder().encode(dom.serialize());
    });
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue(await body);
        controller.close();
      },
    });
    return new Response(stream, { status: response.status, headers: response.headers });
  }
}

// What Pages answers every address without a file with: the built homepage.
const homepage = renderHead(
  readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8"),
  routeMetaFor("/"),
  prerenderBody("/"),
);

describe("an address answered with the homepage's file", () => {
  beforeAll(() => {
    globalThis.HTMLRewriter = DomRewriter;
  });
  afterAll(() => {
    delete globalThis.HTMLRewriter;
  });

  const visit = async (path) => {
    const response = await call(`https://www.pubgtracker.top${path}`, () => html(homepage));
    const { document } = new JSDOM(await response.text()).window;
    return { response, document, root: document.getElementById("root") };
  };

  it.each(["/nope", "/ads.txt", "/.env", "/404", "/a/b/c", "/player/steam", "/player/steam/a/b", "/match/steam/abc", "/overlay/steam"])(
    "%s is a 404, because the app has no page there",
    async (path) => {
      expect((await visit(path)).response.status).toBe(404);
    },
  );

  it.each(["/player/steam/shroud", "/player/steam/%E0%A4%A", "/match/steam/abc/replay", "/overlay/steam/shroud"])(
    "%s stays a 200",
    async (path) => {
      expect((await visit(path)).response.status).toBe(200);
    },
  );

  it("keeps the page's own headers on a 404", async () => {
    const { response } = await visit("/nope");
    expect(response.headers.get("content-type")).toMatch(/^text\/html/);
  });

  it.each([
    ["/player/steam/shroud", "Loading player stats"],
    ["/match/steam/abc/replay", "Loading the replay"],
    ["/nope", "Page not found"],
  ])("%s opens with one line of its own instead of the homepage's article", async (path, line) => {
    const { root } = await visit(path);
    expect(root.querySelector("h1").textContent).toBe(line);
    // Inside the block whose colours the build inlines, so it can be read
    // before the stylesheet arrives.
    expect(root.querySelector(".home-heading h1")).not.toBeNull();
    expect(root.textContent).not.toMatch(/type a nickname/i);
    expect(root.querySelectorAll("h1, h2, .home-heading p")).toHaveLength(1);
  });

  it("keeps the static navigation, which is how a crawler leaves the page", async () => {
    const { root } = await visit("/player/steam/shroud");
    const links = [...root.querySelectorAll(".prerender__nav a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/", "/leaderboards", "/ranks", "/help"]);
  });

  it("holds the footer below the first screen, where the app puts it", async () => {
    const { root } = await visit("/player/steam/shroud");
    expect(root.querySelector(".home-heading").getAttribute("style")).toBe("min-height:75vh");
    expect(root.querySelector("footer")).not.toBeNull();
  });

  // It is a browser source on somebody's stream.
  it("shows nothing at all on the stream overlay", async () => {
    const { root } = await visit("/overlay/steam/shroud");
    expect(root.childElementCount).toBe(0);
    expect(root.textContent.trim()).toBe("");
  });
});

describe("what a page is told about its visitor's country", () => {
  beforeAll(() => {
    globalThis.HTMLRewriter = DomRewriter;
  });
  afterAll(() => {
    delete globalThis.HTMLRewriter;
  });

  const told = async (country, path = "/ranks", next = () => html(homepage)) =>
    (await call(`https://www.pubgtracker.top${path}`, next, country)).headers.get("server-timing");

  it.each(["/", "/ranks", "/ua/ranks", "/player/steam/shroud", "/nope"])("%s may count a visitor from Ukraine", async (path) => {
    expect(await told("UA", path)).toBe(MAY_COUNT_UNASKED);
  });

  it.each(["/", "/ranks", "/ua/ranks", "/player/steam/shroud", "/nope"])("%s has to ask a visitor from Germany", async (path) => {
    expect(await told("DE", path)).toBe("ask-first");
  });

  // This is how cookieChoice.js asks when a browser hides the header of the page.
  it.each([["UA", MAY_COUNT_UNASKED], ["DE", MUST_ASK]])("a request for the headers alone is told the same, %s", async (country, word) => {
    const request = Object.assign(new Request("https://www.pubgtracker.top/", { method: "HEAD" }), { cf: { country } });
    const response = await onRequest({ request, next: () => new Response(null, { headers: { "content-type": "text/html" } }) });
    expect(response.headers.get("server-timing")).toBe(word);
  });

  it("has to ask when the edge does not know the country", async () => {
    expect(await told(undefined)).toBe("ask-first");
    const response = await onRequest({ request: new Request("https://www.pubgtracker.top/ranks"), next: () => html() });
    expect(response.headers.get("server-timing")).toBe("ask-first");
  });

  // A browser that already has the page gets headers only, and keeps the old
  // value of every header that is missing from them. Somebody may have travelled
  // since, so both answers are said aloud.
  it.each([["UA", MAY_COUNT_UNASKED], ["DE", "ask-first"]])("tells a visitor from %s also when the page has not changed", async (country, word) => {
    const unchanged = () => new Response(null, { status: 304, headers: { etag: '"abc"' } });
    const response = await call("https://www.pubgtracker.top/ranks", unchanged, country);
    expect(response.status).toBe(304);
    expect(response.headers.get("etag")).toBe('"abc"');
    expect(response.headers.get("server-timing")).toBe(word);
  });

  it("changes nothing else about the answer", async () => {
    const response = await call("https://www.pubgtracker.top/nope", () => html(homepage), "UA");
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toMatch(/^text\/html/);
    expect(await response.text()).toContain("Page not found");
  });
});

// The router ignores letter case; the built files and the head table do not.
describe("an address in the wrong letter case", () => {
  it.each([
    ["/Ranks?a=1", "/ranks?a=1"],
    ["/UA/ranks", "/ua/ranks"],
    ["/Player", "/player"],
    ["/Player/Steam/AbC", "/player/steam/AbC"],
    ["/MATCH/steam/x/replay?tab=kills", "/match/steam/x/replay?tab=kills"],
  ])("sends %s to %s", async (from, to) => {
    const response = await call(`https://www.pubgtracker.top${from}`);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(`${SITE_ORIGIN}${to}`);
  });

  it("keeps a branch preview on its own host", async () => {
    const response = await call("https://fix-shell.react-tracker.pages.dev/Ranks");
    expect(response.headers.get("location")).toBe("https://fix-shell.react-tracker.pages.dev/ranks");
  });

  // Somebody shortened /ua/ranks. Temporary, because a Ukrainian homepage may
  // one day want the address and browsers remember a permanent redirect.
  it.each(["/ua", "/ua/", "/UA"])("sends %s to the Ukrainian guide", async (path) => {
    const response = await call(`https://www.pubgtracker.top${path}`);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${SITE_ORIGIN}/ua/ranks`);
  });
});
