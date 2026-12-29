import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCTION_API_URL } from "../api/apiBase";
import { contentPolicy } from "../helpers/contentPolicy";
import en from "./en.json";
import ua from "./ua.json";

// The page says in the owner's name what the site does. Nothing else would
// notice the code moving away from it.
const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const read = (file) => readFileSync(join(REPO, file), "utf8");
const languages = [["en", en.pages.privacy], ["ua", ua.pages.privacy]];
const line = (copy, key) => key.split(".").reduce((node, part) => node[part], copy);

test.each([
  ["browser.p1", "MAX_HISTORY_ITEMS", "frontend/src/cookie/store.js"],
  ["browser.p1", "MAX_FAVORITES_ITEMS", "frontend/src/cookie/store.js"],
  ["browser.p1", "MAX_SNAPSHOTS", "frontend/src/component/player/SinceLastVisit.jsx"],
  ["server.i1", "MAX_RECENT_SEARCHES", "backend/modules/recentSearches/normalize.js"],
  ["server.i2", "SNAPSHOT_LIMIT", "backend/modules/rankPointHistory/pgStore.js"],
  ["server.i4", "DEFAULT_MAX_MATCHES", "backend/modules/heatmapAggregate.js"],
])("%s names the limit in the code, %s", (key, constant, file) => {
  const [, value] = new RegExp(`const ${constant} = (\\d+);`).exec(read(file));
  for (const [language, copy] of languages) {
    expect(line(copy, key), language).toMatch(new RegExp(`(?<!\\d)${value}(?!\\d)`));
  }
});

test("nothing is kept in the browser that the page does not name", () => {
  const writers = globSync("**/*.{js,jsx}", { cwd: join(REPO, "frontend/src") })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => !/\.test\.jsx?$|^helpers\/browserStorage\.js$/.test(file))
    .filter((file) => /writeStoredItem\(|\.setItem\(|sessionStorage|indexedDB/.test(read(`frontend/src/${file}`)));
  expect(writers.sort(), "name it in pages.privacy.browser, then list the file here").toEqual([
    "Language/SetLanguage.jsx",
    "component/SetTheme.jsx",
    "component/player/SinceLastVisit.jsx",
    "cookie/store.js",
    "helpers/cookieChoice.js",
    "helpers/replayPrefs.js",
  ]);
});

test("everybody the browser talks to is on the page", () => {
  const RECEIVERS = {
    "api.pubgtracker.top": "Render",
    "fonts.googleapis.com": "Google Fonts",
    "fonts.gstatic.com": "Google Fonts",
    "*.steamstatic.com": "Steam",
    "static.cloudflareinsights.com": "Cloudflare",
    "cloudflareinsights.com": "Cloudflare",
    "www.googletagmanager.com": "Google Analytics",
    "*.google-analytics.com": "Google Analytics",
    "*.analytics.google.com": "Google Analytics",
    "analytics.google.com": "Google Analytics",
    "www.google.com": "Google Analytics",
  };
  const policy = contentPolicy({ pages: ["<script>a()</script>"], apiUrl: PRODUCTION_API_URL });
  const hosts = new Set([...policy.matchAll(/https:\/\/([^\s;/]+)/g)].map(([, host]) => host));
  expect([...hosts].sort()).toEqual(Object.keys(RECEIVERS).sort());
  for (const [language, copy] of languages) {
    for (const name of new Set(Object.values(RECEIVERS))) expect(JSON.stringify(copy), language).toContain(name);
  }
});

test("the buttons and the footer link are called what they are called", () => {
  for (const [{ consent, footer }, copy] of [[en, en.pages.privacy], [ua, ua.pages.privacy]]) {
    expect(copy.analytics.p3).toContain(consent.accept);
    expect(copy.analytics.p3).toContain(consent.decline);
    expect(copy.analytics.p4).toContain(consent.decline);
    expect(copy.analytics.p4).toContain(footer.cookies);
  }
});
