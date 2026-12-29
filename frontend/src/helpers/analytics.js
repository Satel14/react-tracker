import { resolveAbsoluteApiUrl } from "../api/config";
import { reportedLink, reportedPage, reportedReferrer } from "./reportedPage";

const ID = "G-45MK19MZZS";
// Google's own switch: while it is on, the library sends nothing and keeps no cookies.
const OFF_SWITCH = `ga-disable-${ID}`;

let path = null;
let shown = null; // the page on screen, as Google may know it
let counted = null; // the last page Google was told about
let configured = false;
let library = null;
let isCutOff = false;

function gtag() {
  window.dataLayer.push(arguments);
}

// "set" also gives this address to what the library reports by itself.
const tellPage = (page) => gtag("set", {
  ...page,
  page_referrer: counted ? counted.page_location : reportedReferrer(document.referrer, window.location.origin) || undefined,
});

const countView = () => {
  if (!window.gtag || shown === counted) return;
  tellPage(shown);
  gtag("event", "page_view");
  counted = shown;
};

// What the library notices on the page it tells itself through dataLayer. With
// "Page changes based on browser history events" on in GA4 it would count every
// move once more, with the address from the address bar.
const isNewsOfMove = (message) => /^gtm\.historyChange/.test(message?.event);

const filterNews = () => {
  const { dataLayer } = window;
  const push = dataLayer.push;
  dataLayer.push = (...messages) => {
    const passed = messages.filter((message) => !isNewsOfMove(message));
    for (const message of passed) {
      const link = message?.["gtm.elementUrl"];
      if (typeof link === "string") message["gtm.elementUrl"] = reportedLink(link, window.location.origin);
    }
    return push.apply(dataLayer, passed);
  };
};

// Comes on top of the policy the page was served with, so it can only forbid
// more, and it holds until the next page load.
const addPolicy = (policy) => {
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = policy;
  document.head.appendChild(meta);
};

// Now and then the library sends Google a report on itself, real address
// included. Refused elsewhere, it sends it as a request for the library again,
// and that is not needed once it is here.
const allowNoMoreScripts = () => addPolicy("script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com");

const isGoogles = (target) =>
  /(^|\.)google(-analytics|tagmanager)?\.com$/.test(new URL(target.url ?? target, window.location.href).hostname);

// The library holds events back for some seconds and would send them after a no.
// The policy refuses them, but then it tries once more, and in Safari that try
// can leave from the next page. So it is also told that they have arrived.
const cutOff = () => {
  isCutOff = true;
  const api = new URL(resolveAbsoluteApiUrl()).origin;
  addPolicy(`connect-src 'self' ${api} https://cloudflareinsights.com; img-src 'self' data: blob: https://*.steamstatic.com`);
  const { fetch } = window;
  const sendBeacon = navigator.sendBeacon?.bind(navigator);
  window.fetch = async (target, ...rest) => (isGoogles(target) ? new Response() : fetch(target, ...rest));
  if (sendBeacon) navigator.sendBeacon = (target, ...rest) => isGoogles(target) || sendBeacon(target, ...rest);
};

const loadLibrary = () => {
  if (library || !window.gtag) return;
  library = document.createElement("script");
  library.src = `https://www.googletagmanager.com/gtag/js?id=${ID}`;
  library.addEventListener("load", filterNews);
  library.addEventListener("load", allowNoMoreScripts);
  document.head.appendChild(library);
};

// The domain Google chose is not known here, so every one it may use is tried.
const removeCookies = () => {
  const labels = window.location.hostname.split(".");
  const domains = ["", ...labels.map((_label, index) => `; domain=${labels.slice(index).join(".")}`)];
  document.cookie.split("; ").map((cookie) => cookie.split("=")[0]).filter((name) => name.startsWith("_ga"))
    .forEach((name) => domains.forEach((domain) => { document.cookie = `${name}=; path=/; max-age=0${domain}`; }));
};

// False when it takes a new page load, because this page has been cut off.
export const startCounting = () => {
  if (isCutOff) return false;
  if (window.gtag) return true;
  window[OFF_SWITCH] = false;
  window.gtag = gtag;
  if (!configured) {
    configured = true;
    window.dataLayer = window.dataLayer || [];
    gtag("js", new Date());
    // Before "config", which reports a search if there is ?q= in the address.
    tellPage(reportedPage(window.location));
    gtag("config", ID, { send_page_view: false });
  }
  countView();
  // It is 165 KB and must not compete with the page for the connection.
  if (document.readyState === "complete") loadLibrary();
  else window.addEventListener("load", loadLibrary, { once: true });
  return true;
};

export const stopCounting = () => {
  window[OFF_SWITCH] = true;
  delete window.gtag;
  removeCookies();
  if (library && !isCutOff) cutOff();
};

// The router calls this for every address. Two players look the same to Google,
// so the real path decides whether this is a new view.
export const showPage = ({ pathname, search }) => {
  const page = reportedPage({ origin: window.location.origin, pathname, search });
  if (path === pathname && shown.page_location === page.page_location) return;
  path = pathname;
  shown = page;
  countView();
};

// Before a yes, and after a no, there is no gtag and the event goes nowhere.
export const trackEvent = (name, params) => {
  if (typeof window === "undefined" || typeof window.gtag !== "function") return;
  window.gtag("event", name, params);
};
