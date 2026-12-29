import { useLayoutEffect, useReducer } from "react";
import { applyLanguage, hasWords, isReady, languageAt, loadDictionary } from "./dictionary";

// Puts the site into the language of the address it is on. Returns false while
// the words for it are still on their way: the caller shows its loading state
// rather than the page in the wrong language.
//
// For the root component only. Its layout effect runs after every page has
// subscribed to the language and before the browser paints, so no frame is
// drawn in the old one.
export const useAddressLanguage = (pathname) => {
  const [, redraw] = useReducer((count) => count + 1, 0);
  const language = languageAt(pathname);
  const ready = isReady(language);

  useLayoutEffect(() => {
    applyLanguage(language);
    if (hasWords(language)) return undefined;
    // Asked for the first time, or lost earlier: a new page is a new chance.
    const waiting = !isReady(language);
    let wanted = true;
    loadDictionary(language).then(() => {
      if (!wanted) return;
      applyLanguage(language);
      if (waiting) redraw();
    });
    return () => {
      wanted = false;
    };
  }, [language, pathname]);

  return ready;
};

export default useAddressLanguage;
