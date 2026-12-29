import { getLanguage, setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import en from "./en.json";
import { chooseLanguage, DEFAULT_LANGUAGE } from "./chooseLanguage";
import { readStoredItem } from "../helpers/browserStorage";

// English is part of the app, so there is always something to read. The other
// dictionary is downloaded only by the visitors who read it.
const dictionaries = { en };
const downloads = { ua: () => import("./ua.json") };
const pending = {};
const failed = new Set();

setTranslations(dictionaries);
setDefaultLanguage(DEFAULT_LANGUAGE);

export const languageAt = (pathname) =>
  chooseLanguage({ pathname, stored: readStoredItem("lang"), current: getLanguage() });

// Ready to draw: the words are here, or they could not be had and the page
// stays in the language it is in.
export const isReady = (language) => Boolean(dictionaries[language]) || failed.has(language);

export const loadDictionary = (language) => {
  if (dictionaries[language]) return Promise.resolve();
  pending[language] ??= downloads[language]()
    .then((words) => {
      dictionaries[language] = words.default;
      failed.delete(language);
      setTranslations(dictionaries);
    })
    .catch(() => {
      failed.add(language);
    })
    .finally(() => {
      delete pending[language];
    });
  return pending[language];
};

export const applyLanguage = (language) => {
  if (!dictionaries[language]) return;
  if (language !== getLanguage()) setLanguage(language);
  document.documentElement.lang = language === "ua" ? "uk" : "en";
};

export const openLanguage = async (language) => {
  await loadDictionary(language);
  applyLanguage(language);
};
