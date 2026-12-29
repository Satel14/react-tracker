// Gives every URL that is not a file the build wrote a head of its own.
//
// The fixed routes get theirs at build time (see the prerenderHead plugin in
// vite.config.js), but /player/:platform/:gameId, /match/... and /overlay/...
// cannot: there is one URL per player and per match. Cloudflare Pages serves
// build/index.html for all of them, so without this every player page ships the
// homepage's title, description and canonical -- which is what kept them out of
// the index in the first place.
//
// The same fallback answers every unmatched path at 200. pageHeadMeta knows
// which of them have no page; those leave here as a 404. A file that exists only
// through _redirects would too, so it has to be excluded in _routes.json.
//
// _routes.json therefore includes every path and excludes the built assets:
// without that exclusion each of the ~19 hashed files a page load pulls would
// be a billable Function invocation against the 100k/day free allowance.
//
// It reads the URL and the visitor's country, nothing else. Calling the PUBG API
// from here would put Googlebot on a budget shared with the live site.

import { MAY_COUNT_UNASKED, MUST_ASK, mayCountUnasked } from "../src/helpers/consentRule.js";
import { pageHeadMeta, properCase } from "../src/helpers/pageHeadMeta.js";
import { SITE_ORIGIN } from "../src/helpers/routeMeta.js";
import { webApplicationLd } from "../src/helpers/structuredData.js";

// Cloudflare gives every Pages project a permanent alias, and it serves this
// build byte for byte: the whole site, twice, at two addresses. Preview aliases
// are safe -- Cloudflare answers those with x-robots-tag: noindex -- but the
// production one carries no such header, so the only thing that had ever kept
// it out of the index was the cross-domain canonical in each page's head. That
// is one tag standing between a complete duplicate and the search results, and
// it only works on a crawler that reads it. A 301 does not need to be read.
//
// The exact host rather than "anything that is not the site": every branch
// preview lives at <branch>.react-tracker.pages.dev, and that is how a change
// is checked against a real Pages deployment before it merges.
const PAGES_ALIAS = "react-tracker.pages.dev";

const META_BY_KEY = {
  description: ["name", "description"],
  robots: ["name", "robots"],
  "og:title": ["property", "og:title"],
  "og:description": ["property", "og:description"],
  "og:url": ["property", "og:url"],
  "twitter:title": ["name", "twitter:title"],
  "twitter:description": ["name", "twitter:description"],
  "twitter:url": ["name", "twitter:url"],
};

// HTMLRewriter escapes what it writes: lol-html escapes double quotes in an
// attribute value, and setInnerContent with the default html:false escapes
// & < > in text. So the values go in raw -- pre-escaping here would double up
// and ship a literal &amp; in the title.
const setContent = (rewriter, kind, key, value) =>
  rewriter.on(`meta[${kind}="${key}"]`, {
    element(element) {
      element.setAttribute("content", value);
    },
  });

const answer = async (context) => {
  const url = new URL(context.request.url);

  // Before anything else, so no aliased request is ever answered with a body.
  if (url.hostname === PAGES_ALIAS) {
    return Response.redirect(`${SITE_ORIGIN}${url.pathname}${url.search}`, 301);
  }

  // Temporary: a Ukrainian homepage may want this address one day, and browsers
  // remember a permanent redirect.
  if (/^\/ua\/?$/i.test(url.pathname)) {
    return Response.redirect(`${url.origin}/ua/ranks${url.search}`, 302);
  }

  const path = properCase(url.pathname);
  if (path !== url.pathname) {
    return Response.redirect(`${url.origin}${path}${url.search}`, 301);
  }

  const meta = pageHeadMeta(url.pathname);

  // A fixed route: the build already wrote and verified that file's head, so
  // hand it straight back untouched.
  if (!meta) return context.next();

  // A revalidation would 304 with no body to rewrite, and the browser would
  // keep whatever head it cached before this Function existed -- on that URL,
  // forever. Ask for the whole document instead.
  const request = new Request(context.request);
  request.headers.delete("If-None-Match");
  request.headers.delete("If-Modified-Since");

  const response = await context.next(request);

  // Only a real HTML document is ours to touch. An asset that slipped past
  // _routes.json, a redirect, an error: all pass through unread.
  const type = response.headers.get("content-type") || "";
  const isHtml = response.status === 200 && type.includes("text/html");

  // A path under /data/ that comes back as HTML is a file that is not there:
  // Pages answered it with the single-page-app fallback. For a page that
  // fallback is the whole reason deep links work; here it would hand a web
  // document to someone who asked for a data file, under a 200, which is the
  // one place on this site we are actively asking people to cite. So it says
  // no instead -- and says it uncached, so publishing the missing file fixes
  // the URL rather than leaving a stale answer in front of it.
  if (url.pathname.startsWith("/data/") && isHtml) {
    return new Response("Not found\n", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  if (!isHtml) return response;

  let rewriter = new HTMLRewriter().on("title", {
    element(element) {
      element.setInnerContent(meta.title);
    },
  });

  for (const [key, value] of Object.entries({
    description: meta.description,
    robots: meta.robots,
    "og:title": meta.title,
    "og:description": meta.description,
    "twitter:title": meta.title,
    "twitter:description": meta.description,
    ...(meta.canonical ? { "og:url": meta.canonical, "twitter:url": meta.canonical } : {}),
  })) {
    const [kind, name] = META_BY_KEY[key];
    rewriter = setContent(rewriter, kind, name, value);
  }

  // A URL with no canonical of its own is one the router will not match, and
  // the canonical is removed below for exactly that reason. These two were
  // left behind still naming the homepage -- an identity claim on a page we are
  // telling Google to ignore, which is worse than making no claim at all.
  if (!meta.canonical) {
    for (const selector of ['meta[property="og:url"]', 'meta[name="twitter:url"]']) {
      rewriter = rewriter.on(selector, {
        element(element) {
          element.remove();
        },
      });
    }
  }

  // The shell's node is a placeholder that named the site root and carried the
  // homepage's description. The build rebuilds it per route; until now this
  // Function did not touch it, so every player and match URL shipped structured
  // data contradicting the canonical beside it. `html: true` because the JSON
  // must land as text: the default escaping would turn every & in it into
  // &amp; and leave a node that does not parse.
  rewriter = rewriter.on('script[type="application/ld+json"]', {
    element(element) {
      element.setInnerContent(
        webApplicationLd({
          url: meta.canonical || SITE_ORIGIN,
          description: meta.description,
        }),
        { html: true },
      );
    },
  });

  rewriter = rewriter.on('link[rel="canonical"]', {
    element(element) {
      if (meta.canonical) {
        element.setAttribute("href", meta.canonical);
        return;
      }
      // No canonical of its own -- a URL the router will not match. Leaving the
      // homepage's in place would tell Google this is the homepage; removing it
      // lets the noindex above speak for itself.
      element.remove();
    },
  });

  // The body is the homepage's too. Its heading block stays, because its colours
  // are already inlined in the head, and so do the static nav and the footer,
  // held below the first screen the way .content holds it in the app.
  if (meta.heading) {
    rewriter = rewriter
      .on("#root > .home-heading", {
        element(element) {
          element.setAttribute("style", "min-height:75vh");
        },
      })
      .on("#root > .home-heading h1", {
        element(element) {
          element.setInnerContent(meta.heading);
        },
      })
      .on("#root > .home-heading p, #root > .home-guide-links, #root > .home-intro", {
        element(element) {
          element.remove();
        },
      });
  } else {
    rewriter = rewriter.on("#root > *", {
      element(element) {
        element.remove();
      },
    });
  }

  const page = rewriter.transform(response);
  return meta.status ? new Response(page.body, { status: meta.status, headers: page.headers }) : page;
};

// Whether this visitor has to be asked travels in a header and not in the HTML,
// so one copy of a page serves everybody. Server-Timing is the header a page can
// read about itself. Both answers are said: a 304 replaces only what it brings.
export const onRequest = async (context) => {
  const response = await answer(context);
  const marked = new Response(response.body, response);
  marked.headers.append("Server-Timing", mayCountUnasked(context.request.cf?.country) ? MAY_COUNT_UNASKED : MUST_ASK);
  return marked;
};
