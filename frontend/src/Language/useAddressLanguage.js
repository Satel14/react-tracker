import { useLayoutEffect, useReducer } from "react";
import { applyLanguage, isReady, languageAt, loadDictionary } from "./dictionary";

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
    if (ready) {
      applyLanguage(language);
      return undefined;
    }
    let wanted = true;
    loadDictionary(language).then(() => {
      if (wanted) redraw();
    });
    return () => {
      wanted = false;
    };
  }, [language, ready]);

  return ready;
};

export default useAddressLanguage;
