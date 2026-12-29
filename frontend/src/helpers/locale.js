import { getLanguage } from "react-switch-lang";

const LANG_TO_LOCALE = {
  en: "en-US",
  ua: "uk-UA",
};

// The language on screen, not the saved choice: a reader who arrived on a
// Ukrainian page never made one.
export const getCurrentLocale = () => LANG_TO_LOCALE[getLanguage()] || LANG_TO_LOCALE.en;

// The server writes its texts in English: 562h, 28m 10s, 707m, 749.6 km. Next to
// hours or seconds an m is minutes.
const TIME = { h: "год", m: "хв", s: "с" };
const DISTANCE = { km: "км", m: "м" };
export const localUnits = (text) => {
  if (getLanguage() !== "ua") return text;
  const units = /\d[hs]/.test(text) ? TIME : DISTANCE;
  return text.replace(/(\d) ?(km|h|m|s)(?!\p{L})/gu, (_match, digit, unit) => `${digit}\u00a0${units[unit]}`);
};

// toFixed, with the decimal sign of the language on screen.
export const fixed = (value, digits) =>
  Number(Number(value).toFixed(digits)).toLocaleString(getCurrentLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
