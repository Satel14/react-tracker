import { canonicalFor, routeMetaFor } from "./routeMeta.js";
import { pageHeadMeta } from "./pageHeadMeta.js";

// The title and the canonical address a fresh load of this path would carry:
// the build writes them for a fixed route, the Pages Function for everything
// else -- both from these same tables, so a client-side visit can arrive at the
// identical head.
const pathOf = (pathname) => String(pathname || "").split("?")[0];

export const titleFor = (pathname) => {
  const path = pathOf(pathname);
  return routeMetaFor(path)?.title || pageHeadMeta(path)?.title || null;
};

export const canonicalAt = (pathname) => {
  const path = pathOf(pathname);
  return routeMetaFor(path) ? canonicalFor(path) : pageHeadMeta(path)?.canonical || null;
};

export default titleFor;
