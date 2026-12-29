import { getLanguage } from "react-switch-lang";
import { languageForPath, translationFor } from "./routeMeta.js";

// The page a link should open: its Ukrainian twin for a Ukrainian reader, the
// path itself when there is none. `from` is the address the link stands on; an
// article's own address decides its language.
export const localisedPath = (path, from) =>
  translationFor(path, languageForPath(from) || getLanguage()) || path;

export default localisedPath;
