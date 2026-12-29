import { titleFor } from "./documentTitle.js";
import { routeMetaFor } from "./routeMeta.js";

// What Google Analytics is told about a page: what kind of page it is, never
// whose. Only what is listed here gets through, so an address nobody thought of
// gives nothing away.
const KINDS = [
  [/^\/player\/(steam|xbox|psn|kakao|stadia)\/[^/]+\/?$/, "/player/$1/:name"],
  [/^\/match\/(steam|xbox|psn|kakao|stadia)\/[^/]+\/replay\/?$/, "/match/$1/:id/replay"],
];
// A tab, a leaderboard, and the site a visitor came from.
const QUERY_WORDS = /^(tab|platform|mode|season|utm_\w+)$/;

const kindOf = (pathname) => {
  if (routeMetaFor(pathname)) return pathname;
  const kind = KINDS.find(([pattern]) => pattern.test(pathname));
  return kind ? pathname.replace(...kind) : "/404";
};

export const reportedPage = ({ origin, pathname, search }) => {
  const kind = kindOf(pathname);
  const query = String(new URLSearchParams([...new URLSearchParams(search)].filter(([word]) => QUERY_WORDS.test(word))));
  return { page_location: `${origin}${kind}${query && `?${query}`}`, page_title: titleFor(kind) };
};

// Of another site only its name: a page there may be somebody's profile or clip.
const siteOf = (url) => url.replace(/^([^:]+:\/\/[^/?#]+).*$/, "$1/");

export const reportedReferrer = (referrer, origin) =>
  referrer.startsWith(`${origin}/`) ? reportedPage(new URL(referrer)).page_location : siteOf(referrer);

// The published files are counted by their names.
export const reportedLink = (url, origin) => (url.startsWith(`${origin}/data/`) ? url : siteOf(url));
