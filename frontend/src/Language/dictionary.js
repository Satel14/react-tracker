import { getLanguage, setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import en from "./en.json";
import { chooseLanguage, DEFAULT_LANGUAGE, LANGUAGES } from "./chooseLanguage";
import { readStoredItem } from "../helpers/browserStorage";

// English is part of the app, so there is always something to read. The other
// dictionary is downloaded only by the visitors who read it.
const dictionaries = { en };
const downloads = { ua: () => import("./ua.json") };
const pending = {};
const failed = new Set();

// A download that hangs must not hold back the page.
const PATIENCE_MS = 6000;
const inTime = (download) =>
  Promise.race([download, new Promise((_resolve, reject) => { setTimeout(reject, PATIENCE_MS); })]);

setTranslations(dictionaries);
setDefaultLanguage(DEFAULT_LANGUAGE);

// The language on screen, kept for a reload of this tab. Not in localStorage:
// opening one Ukrainian article is not a choice for good.
const VISIT_KEY = "visitLanguage";
let isApplied = false;
const visitLanguage = () => {
  try {
    const saved = window.sessionStorage.getItem(VISIT_KEY);
    return LANGUAGES.includes(saved) ? saved : null;
  } catch {
    return null;
  }
};

export const languageAt = (pathname) =>
  chooseLanguage({
    pathname,
    stored: readStoredItem("lang"),
    current: (!isApplied && visitLanguage()) || getLanguage(),
  });

export const hasWords = (language) => Boolean(dictionaries[language]);

// Ready to draw: the words are here, or they could not be had and the page
// stays in the language it is in.
export const isReady = (language) => hasWords(language) || failed.has(language);

export const loadDictionary = (language) => {
  if (dictionaries[language]) return Promise.resolve();
  pending[language] ??= inTime(downloads[language]())
    .then((words) => {
      // The library reads this very object. Handing it over again would redraw
      // every page, and some load their data again with each redraw.
      dictionaries[language] = words.default;
      failed.delete(language);
    })
    .catch(() => {
      failed.add(language);
    })
    .finally(() => {
      delete pending[language];
    });
  return pending[language];
};

// Declares the language that is on screen, which is the old one while the words
// of the new one are missing.
export const applyLanguage = (language) => {
  if (hasWords(language) && language !== getLanguage()) setLanguage(language);
  document.documentElement.lang = getLanguage() === "ua" ? "uk" : "en";
  if (!hasWords(language)) return;
  isApplied = true;
  try {
    window.sessionStorage.setItem(VISIT_KEY, language);
  } catch {
    // Refused storage costs the language after a reload, nothing more.
  }
};

export const openLanguage = async (language) => {
  await loadDictionary(language);
  applyLanguage(language);
};
