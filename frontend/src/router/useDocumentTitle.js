import { useEffect } from "react";
import { canonicalAt, titleFor } from "../helpers/documentTitle";

export const setCanonical = (href) => {
  const link = document.querySelector('link[rel="canonical"]');
  if (!href) {
    link?.remove();
    return;
  }
  const target = link || document.head.appendChild(document.createElement("link"));
  target.rel = "canonical";
  target.href = href;
};

// The server writes the head of the first page only. Every visit after it
// happens in the browser, and without this the tab kept the first page's title
// for good, and Safari shared the first page's address.
export const useDocumentTitle = (pathname) => {
  useEffect(() => {
    const title = titleFor(pathname);
    if (title) document.title = title;
    setCanonical(canonicalAt(pathname));
  }, [pathname]);
};

export default useDocumentTitle;
