// The Content-Security-Policy the site is served with. vite.config.js computes
// it from the finished pages, so an inline script that changes brings its new
// hash along. A wrong policy breaks the site without an error anywhere: check a
// change in a browser console, on a real deployment.

import { createHash } from "node:crypto";
import { SITE_ORIGIN } from "./routeMeta.js";

// The parser normalises line ends before a script or a handler is hashed.
const hash = (code) =>
  `'sha256-${createHash("sha256").update(code.replace(/\r\n?/g, "\n")).digest("base64")}'`;

const decode = (attribute) =>
  attribute
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

const inlineScripts = (html) =>
  [...html.matchAll(/<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/g)]
    .filter(([, attributes]) => !/type="application\/(?:ld\+)?json"/.test(attributes))
    .map(([, , code]) => hash(code));

const inlineHandlers = (html) =>
  [...html.matchAll(/\son[a-z]+="([^"]*)"/g)].map(([, code]) => hash(decode(code)));

const unique = (values) => [...new Set(values)];

// Allowed only while the built code asks for them.
const ICON_HOSTS = ["https://cdn.jsdelivr.net", "https://icons.iconarchive.com"];

export const contentPolicy = ({ pages, code, apiUrl }) => {
  const scripts = unique(pages.flatMap(inlineScripts));
  if (!scripts.length) throw new Error("content policy: found no inline script in the built pages");
  const handlers = unique(pages.flatMap(inlineHandlers));

  const directives = {
    "default-src": ["'none'"],
    "script-src": [
      "'self'",
      ...scripts,
      ...(handlers.length ? ["'unsafe-hashes'", ...handlers] : []),
      // The path matters: other scripts on this host can carry anybody's code.
      "https://www.googletagmanager.com/gtag/js",
      // Cloudflare adds its visit counter to every page by itself.
      "https://static.cloudflareinsights.com",
    ],
    // antd writes its styles at run time, and OBS users add their own.
    "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    "font-src": ["'self'", "https://fonts.gstatic.com"],
    "img-src": [
      "'self'",
      "data:",
      "blob:",
      // Avatars in players saved before the site stopped using Steam's.
      "https://*.steamstatic.com",
      ...ICON_HOSTS.filter((host) => code.includes(host)),
      "https://*.google-analytics.com",
      "https://www.googletagmanager.com",
    ],
    "connect-src": unique([
      "'self'",
      new URL(apiUrl, SITE_ORIGIN).origin,
      "https://*.google-analytics.com",
      "https://*.analytics.google.com",
      "https://analytics.google.com",
      "https://www.googletagmanager.com",
      "https://cloudflareinsights.com",
    ]),
    "manifest-src": ["'self'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };

  return Object.entries(directives).map(([name, sources]) => `${name} ${sources.join(" ")}`).join("; ");
};

export default contentPolicy;
