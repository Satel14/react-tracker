// The nightly job commits new census numbers and every commit is a deploy. In
// the bundle they renamed the entry file and all files that import from it, so
// each day a returning visitor downloaded the app again. In the page they rename
// nothing. Used by vite.config.js for the browser build only: tests, the dev
// server and the prerender read src/data/tierCensus.json itself.

export const CENSUS_TAG_ID = "tier-census";

export const censusJson = (snapshot) => JSON.stringify(snapshot).replace(/</g, "\\u003c");

export const CENSUS_FROM_PAGE =
  `export default JSON.parse(document.getElementById("${CENSUS_TAG_ID}")?.textContent || "null");`;
