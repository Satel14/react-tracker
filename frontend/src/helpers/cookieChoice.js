import { startCounting, stopCounting } from "./analytics";
import { readStoredItem, writeStoredItem } from "./browserStorage";
import { MAY_COUNT_UNASKED } from "./consentRule";

// Not "cookierulebro": that yes was given to a text about something else.
export const CHOICE_KEY = "analyticsConsent";
export const CHOICE_OPENED = "consent:opened";

const answer = () => {
  const stored = readStoredItem(CHOICE_KEY);
  return stored === "granted" || stored === "denied" ? stored : null;
};

// functions/_middleware.js says it in a header of this very page.
const needsNoQuestion = () =>
  Boolean(window.performance?.getEntriesByType?.("navigation")[0]?.serverTiming?.some(({ name }) => name === MAY_COUNT_UNASKED));

export const hasToAsk = () => !answer() && !needsNoQuestion();

export const applyChoice = () => (hasToAsk() || answer() === "denied" ? stopCounting() : startCounting());

export const choose = (next) => {
  writeStoredItem(CHOICE_KEY, next);
  // A yes after a no: this page is cut off from Google, a new one is not.
  if (applyChoice() === false) window.location.reload();
};

export const openChoice = () => window.dispatchEvent(new CustomEvent(CHOICE_OPENED));
