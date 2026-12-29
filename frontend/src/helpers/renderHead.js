// Rewrites the built shell's <head> for one route, and puts a nav -- and for
// most routes a heading and a sentence -- inside the mount point.
//
// Pure: the prerenderHead plugin in vite.config.js does the reading and writing.
// Every substitution must match exactly once and the function throws otherwise
// -- four of the shell's meta tags carry `content=` on the line after the tag
// name, so a pattern built around a single space silently matches nothing, and
// the route would ship its own title over the homepage's description with no
// error anywhere.

// Extension spelled out, unlike the rest of src/: vite.config.js imports this
// under Node's resolver, where extensionless ESM specifiers do not resolve.
import { alternatesFor, canonicalFor, NAV_ROUTES, routeMetaFor, translationFor } from "./routeMeta.js";
import { webApplicationLd } from "./structuredData.js";

const escape = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// `\s+` rather than a literal space: that is what spans the newline and indent
// between the tag name and its content attribute.
const metaPattern = (attr, key) =>
  new RegExp(`<meta\\s+${attr}="${key}"\\s+content="[^"]*"\\s*/?>`, "g");

const replaceOnce = (html, pattern, replacement, what) => {
  const found = html.match(pattern);
  if (!found || found.length !== 1) {
    throw new Error(
      `renderHead: expected exactly one ${what} in the shell, found ${found ? found.length : 0}`,
    );
  }
  // A function replacement so a "$&" or "$1" in the copy stays literal.
  return html.replace(pattern, () => replacement);
};

// English, like the rest of the shell: the static HTML is what a crawler and a
// visitor see before the bundle runs, and language is chosen client-side.
const NAV_LABEL = "Site";

const required = ["path", "file", "title", "description"];

// `article` is markup rendered from the page's own components by
// prerenderBody. When a route has one it replaces the hand-written stub
// entirely: the stub exists to give a crawler something to read, and the
// article is that, in full.
export const renderHead = (shell, route, article = null) => {
  if (!route) throw new Error("renderHead: no route meta given");
  for (const field of required) {
    if (!route[field]) throw new Error(`renderHead: route meta is missing ${field}`);
  }
  if (route.body && (!route.h1 || !route.intro)) {
    throw new Error(`renderHead: ${route.path} asks for body text but has no h1 or intro`);
  }

  const url = canonicalFor(route.path);
  const title = escape(route.title);
  const description = escape(route.description);
  const robots = escape(route.robots || "index, follow");

  // Emitted beside the canonical rather than as a rewrite of their own: the
  // shell has no alternates to replace, and a page with no twin gets none.
  const alternates = alternatesFor(route.path)
    .map((alt) => `<link rel="alternate" hreflang="${alt.hreflang}" href="${alt.href}" />`)
    .join("");

  const rewrites = [
    [/<html lang="[^"]*">/g, `<html lang="${escape(route.lang || "en")}">`, "<html lang>"],
    [/<title>[^<]*<\/title>/g, `<title>${title}</title>`, "<title>"],
    [
      metaPattern("name", "description"),
      `<meta name="description" content="${description}" />`,
      'meta name="description"',
    ],
    [
      metaPattern("name", "robots"),
      `<meta name="robots" content="${robots}" />`,
      'meta name="robots"',
    ],
    [
      /<link rel="canonical"[^>]*>/g,
      `<link rel="canonical" href="${url}" />${alternates}`,
      'link rel="canonical"',
    ],
    [metaPattern("property", "og:url"), `<meta property="og:url" content="${url}" />`, "og:url"],
    [
      metaPattern("property", "og:title"),
      `<meta property="og:title" content="${title}" />`,
      "og:title",
    ],
    [
      metaPattern("property", "og:description"),
      `<meta property="og:description" content="${description}" />`,
      "og:description",
    ],
    [metaPattern("name", "twitter:url"), `<meta name="twitter:url" content="${url}" />`, "twitter:url"],
    [
      metaPattern("name", "twitter:title"),
      `<meta name="twitter:title" content="${title}" />`,
      "twitter:title",
    ],
    [
      metaPattern("name", "twitter:description"),
      `<meta name="twitter:description" content="${description}" />`,
      "twitter:description",
    ],
    // The shell's WebApplication block is a placeholder: it named the site root
    // and carried the homepage's description on every page, so each route's
    // structured data contradicted its own canonical and described the wrong
    // page. Rebuilt rather than patched, from the same helper the Pages
    // Function uses -- one node, one place it is written.
    [
      /<script type="application\/ld\+json">[\s\S]*?<\/script>/g,
      `<script type="application/ld+json">
${webApplicationLd({ url, description: route.description })}
  </script>`,
      "structured-data block",
    ],
  ];

  let html = shell;
  for (const [pattern, replacement, what] of rewrites) {
    html = replaceOnce(html, pattern, replacement, what);
  }

  // The nav goes into every shell, the prose does not. The homepage is
  // body:false because its file is also what Pages serves for every unmatched
  // URL, and its prose would then be duplicated across an unbounded set of
  // them. A nav is site furniture -- identical on every page by design, and
  // pointing only at pages we want indexed -- so it carries none of that.
  // A Ukrainian article links to the Ukrainian twin where there is one.
  const twin = (item) => routeMetaFor(translationFor(item.path, route.translations || "en")) || item;
  const nav = [
    `<nav class="prerender__nav" aria-label="${escape(NAV_LABEL)}">`,
    ...NAV_ROUTES.map(twin).map((item) => `<a href="${item.path}">${escape(item.nav)}</a>`),
    "</nav>",
  ].join("");

  // Not escaped, unlike everything above: this is markup we generated from our
  // own components, and escaping it would ship the tags as visible text.
  //
  // Outside the .prerender wrapper too. That wrapper is a 40rem centred column
  // with 96px of padding, sized for a heading and a sentence; an article inside
  // it renders down a narrow strip. The nav's own class stands on its own.
  if (article) {
    return replaceOnce(
      html,
      /<div id="root"><\/div>/g,
      `<div id="root">${nav}${article}</div>`,
      'empty <div id="root">',
    );
  }

  const prose = route.body
    ? `<h1>${escape(route.h1)}</h1><p>${escape(route.intro)}</p>`
    : "";

  return replaceOnce(
    html,
    /<div id="root"><\/div>/g,
    `<div id="root"><div class="prerender">${nav}${prose}</div></div>`,
    'empty <div id="root">',
  );
};
