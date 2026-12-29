import { startCounting, stopCounting } from "./analytics";
import { readStoredItem, writeStoredItem } from "./browserStorage";
import { MAY_COUNT_UNASKED, MUST_ASK } from "./consentRule";

// Not "cookierulebro": that yes was given to a text about something else.
export const CHOICE_KEY = "analyticsConsent";
export const CHOICE_OPENED = "consent:opened";

const answer = () => {
  const stored = readStoredItem(CHOICE_KEY);
  return stored === "granted" || stored === "denied" ? stored : null;
};

let toldLater = null;

// functions/_middleware.js says it in a header of this very page.
const ruleHere = () => {
  const header = window.performance?.getEntriesByType?.("navigation")[0]?.serverTiming ?? [];
  return header.map(({ name }) => name).find((name) => name === MAY_COUNT_UNASKED || name === MUST_ASK) ?? toldLater;
};

const known = () => answer() ?? ruleHere();

// Safari hides that header from the page after a redirect, and pubgtracker.top
// is one; before 16.4 it always does. Then the edge is asked for it once more.
const askEdge = async () => {
  const response = await fetch("/", { method: "HEAD", cache: "no-store" }).catch(() => null);
  toldLater = response?.headers.get("server-timing")?.includes(MAY_COUNT_UNASKED) ? MAY_COUNT_UNASKED : MUST_ASK;
};

// Until then nobody is asked, nothing is counted and no cookie is deleted.
export const whenKnown = (callback) => (known() ? callback() : askEdge().then(callback));

export const hasToAsk = () => known() === MUST_ASK;

export const applyChoice = () => (["granted", MAY_COUNT_UNASKED].includes(known()) ? startCounting() : stopCounting());

export const choose = (next) => {
  writeStoredItem(CHOICE_KEY, next);
  // A yes after a no: this page is cut off from Google, a new one is not.
  if (applyChoice() === false) window.location.reload();
};

export const openChoice = () => window.dispatchEvent(new CustomEvent(CHOICE_OPENED));
