import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

// A page opened by a link starts at its top, and so does a screen reader. Back
// and Forward are left alone: the browser puts their old position back itself.
export const usePageStart = () => {
  const mainRef = useRef(null);
  const { pathname, hash } = useLocation();
  const navigationType = useNavigationType();

  // The browser may look for the section of a link from outside just while the
  // app takes the place of the static page. A reload and Back have a position.
  useLayoutEffect(() => {
    if (!hash || performance.getEntriesByType?.("navigation")[0]?.type !== "navigate") return;
    document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
    // Only for the address the visit began with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (navigationType === "POP" || hash) return;
    window.scrollTo(0, 0);
    const main = mainRef.current;
    if (!main) return;
    // The phone menu may still be closing, and until then the page behind it
    // takes no focus.
    main.inert = false;
    main.focus({ preventScroll: true });
    // The path alone: filters and tabs live in the query string and must not
    // move the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return mainRef;
};

export default usePageStart;
