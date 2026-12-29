import { getLanguage } from "react-switch-lang";
import { pluralUa } from "./pluralUa";

// `forms` as the dictionaries keep them: "match|matches", «матч|матчі|матчів».
export const countWord = (count, forms) => {
  const words = forms.split("|");
  return getLanguage() === "ua" ? pluralUa(count, words) : words[count === 1 ? 0 : 1];
};
