import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const publicDir = fileURLToPath(new URL("../../public/", import.meta.url));
const read = (name) => readFileSync(`${publicDir}${name}`, "utf8").replace(/\r\n/g, "\n");
const routes = JSON.parse(read("_routes.json"));

// "/assets/*" -> 31536000, for every rule in _headers that sets a lifetime.
const lifetimes = () => {
  const found = new Map();
  let path = null;
  for (const line of read("_headers").split("\n")) {
    if (/^\//.test(line)) path = line.trim();
    const age = /^\s+Cache-Control:.*max-age=(\d+)/i.exec(line);
    if (path && age) found.set(path, Number(age[1]));
  }
  return found;
};

const HOUR = 3600;

// Pages answers a missing file with the nearest 404.html up the folder tree, and
// with the homepage at 200 when there is none. _headers goes by the address, so
// without these files that homepage is what gets the folder's long lifetime.
describe("a file that is not there", () => {
  const longLived = [...lifetimes()].filter(([, age]) => age > HOUR).map(([path]) => path);

  it("finds the folders it is meant to be guarding", () => {
    expect(longLived).toEqual(["/assets/*", "/images/*", "/map-icons/*", "/map-hi/*"]);
  });

  it.each(longLived)("%s has a not-found page of its own", (pattern) => {
    const file = `${pattern.slice(1, -1)}404.html`;
    expect(existsSync(`${publicDir}${file}`), `public/${file} is missing`).toBe(true);
    expect(read(file)).toContain("Not found");
  });

  // A top-level one tells Pages this is not a single-page app, and every
  // /player/... link stops working.
  it("never gets a top-level not-found page", () => {
    expect(existsSync(`${publicDir}404.html`)).toBe(false);
  });
});

// The Function answers 404 for every address it has no page for, so a file that
// only _redirects knows about must not reach it.
describe("a rewrite that has to answer 200", () => {
  const rewrites = read("_redirects")
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([from, , status]) => from?.startsWith("/") && status === "200")
    .map(([from]) => from);

  it("includes the Search Console file", () => {
    expect(rewrites).toContain("/google4fb6a85272b47cc5.html");
  });

  it.each(rewrites)("%s is kept away from the Pages Function", (from) => {
    expect(routes.exclude).toContain(from);
  });
});

describe("the headers of every page", () => {
  const everyPage = /^\/\*\n((?:\s+.+\n)+)/m.exec(read("_headers"))[1];

  it("keep the site out of frames and away from the camera and the like", () => {
    expect(everyPage).toMatch(/X-Frame-Options: DENY/);
    expect(everyPage).toMatch(/Permissions-Policy: .*camera=\(\)/);
    // Both are used by the site itself: the replay, and "copy link".
    expect(everyPage).not.toMatch(/fullscreen|clipboard/);
  });

  // The build puts the real policy here; see contentPolicy.js.
  it("leave the place the build writes the content policy into", () => {
    expect(everyPage).toMatch(/Content-Security-Policy: __CONTENT_POLICY__\n/);
  });
});
