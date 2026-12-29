import { getLanguage } from "react-switch-lang";

const LANG_TO_LOCALE = {
  en: "en-US",
  ua: "uk-UA",
};

// The language on screen, not the saved choice: a reader who arrived on a
// Ukrainian page never made one.
export const getCurrentLocale = () => LANG_TO_LOCALE[getLanguage()] || LANG_TO_LOCALE.en;
