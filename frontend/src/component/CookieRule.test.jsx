import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import en from "../Language/en.json";
import { MAY_COUNT_UNASKED, MUST_ASK } from "../helpers/consentRule";

const KEY = "analyticsConsent";
const { fetch } = window;
let CookieRule, Footer, MemoryRouter;

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  ({ MemoryRouter } = await import("react-router-dom"));
  const { setTranslations, setDefaultLanguage } = await import("react-switch-lang");
  ({ default: CookieRule } = await import("./CookieRule"));
  ({ default: Footer } = await import("./Footer"));
  setTranslations({ en });
  setDefaultLanguage("en");
});

afterEach(() => {
  vi.restoreAllMocks();
  library()?.remove();
  window.fetch = fetch;
  for (const name of ["gtag", "dataLayer", "ga-disable-G-45MK19MZZS"]) delete window[name];
  document.cookie = "_ga=; path=/; max-age=0";
});

const library = () => document.querySelector('script[src*="googletagmanager.com"]');
const banner = () => screen.queryByRole("region", { name: en.consent.label });
const button = (name) => screen.getByRole("button", { name });
const open = () => render(<MemoryRouter><CookieRule /><Footer /></MemoryRouter>);
// What the edge says about the visitor's country, next to entries of its own.
const edgeSays = (word) =>
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ serverTiming: [{ name: "cfEdge" }, { name: word }] }]);

describe("a visitor who has to be asked", () => {
  beforeEach(() => edgeSays(MUST_ASK));

  test("is asked, and nothing starts before the answer", () => {
    document.cookie = "_ga=from-an-earlier-visit; path=/";
    open();
    expect(banner()).toBeInTheDocument();
    expect(library()).toBeNull();
    expect(window.gtag).toBeUndefined();
    expect(document.cookie).toBe("");
  });

  // The old button belonged to a text about search history and favourites.
  test.each(["cookierulebro", KEY])("is asked again when all that is stored is a 1 under %s", (key) => {
    localStorage.setItem(key, "1");
    open();
    expect(banner()).toBeInTheDocument();
  });

  test("Accept starts the counting, now and on the next visit", () => {
    const visit = open();
    fireEvent.click(button("Accept"));
    expect(banner()).toBeNull();
    expect(library()).not.toBeNull();
    expect(localStorage.getItem(KEY)).toBe("granted");

    visit.unmount();
    library().remove();
    delete window.gtag;
    open();
    expect(banner()).toBeNull();
    expect(window.gtag).toBeInstanceOf(Function);
  });

  test("Decline is remembered, and nothing of Google's ever comes", () => {
    const visit = open();
    fireEvent.click(button("Decline"));
    expect(banner()).toBeNull();
    expect(localStorage.getItem(KEY)).toBe("denied");
    visit.unmount();
    open();
    expect(banner()).toBeNull();
    expect(library()).toBeNull();
    expect(window.gtag).toBeUndefined();
  });

  test("the two answers look the same and there is a way to read more", () => {
    open();
    expect(button("Accept").className).toBe(button("Decline").className);
    expect(within(banner()).getByRole("link")).toHaveAttribute("href", "/privacy");
  });
});

describe("a visitor who need not be asked", () => {
  beforeEach(() => edgeSays(MAY_COUNT_UNASKED));

  test("sees no question and is counted, without one more request", () => {
    vi.spyOn(window, "fetch");
    open();
    expect(banner()).toBeNull();
    expect(library()).not.toBeNull();
    expect(window.fetch).not.toHaveBeenCalled();
  });

  test("can still say no from the footer, and that holds on the next visit", () => {
    const visit = open();
    document.cookie = "_ga=1; path=/";
    fireEvent.click(button(en.footer.cookies));
    fireEvent.click(button("Decline"));
    expect(document.cookie).toBe("");
    expect(window["ga-disable-G-45MK19MZZS"]).toBe(true);

    visit.unmount();
    library().remove();
    open();
    expect(banner()).toBeNull();
    expect(window.gtag).toBeUndefined();
  });
});

// Safari does so after a redirect, and pubgtracker.top is one. Before 16.4 it
// never shows the header.
describe("a browser that does not show the page its own header", () => {
  let reply;
  beforeEach(() => {
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ serverTiming: [] }]);
    vi.spyOn(window, "fetch").mockReturnValue(new Promise((resolve, reject) => { reply = { resolve, reject }; }));
    document.cookie = "_ga=from-an-earlier-visit; path=/";
  });
  const edgeAnswers = (header) =>
    act(async () => reply.resolve(new Response(null, { headers: header ? { "Server-Timing": header } : {} })));

  test("asks the edge once more, and leaves everything as it is until then", () => {
    open();
    expect(window.fetch.mock.calls).toEqual([["/", { method: "HEAD", cache: "no-store" }]]);
    expect(banner()).toBeNull();
    expect(window.gtag).toBeUndefined();
    expect(document.cookie).toBe("_ga=from-an-earlier-visit");
  });

  test("counts a visitor who need not be asked, and not as a new one", async () => {
    open();
    await edgeAnswers(`cfEdge;dur=4, ${MAY_COUNT_UNASKED}`);
    expect(banner()).toBeNull();
    expect(library()).not.toBeNull();
    expect(document.cookie).toBe("_ga=from-an-earlier-visit");
  });

  test.each([
    ["the edge says so", () => edgeAnswers(`cfEdge;dur=4, ${MUST_ASK}`)],
    ["the edge says nothing", () => edgeAnswers("")],
    ["there is no answer", () => act(async () => reply.reject(new TypeError("Load failed")))],
  ])("asks the visitor when %s", async (_why, arrive) => {
    open();
    await arrive();
    expect(banner()).toBeInTheDocument();
    expect(document.body).toHaveFocus();
    expect(library()).toBeNull();
    expect(document.cookie).toBe("");
  });

  test("does not close a question that was opened from the footer meanwhile", async () => {
    open();
    fireEvent.click(button(en.footer.cookies));
    await edgeAnswers(MAY_COUNT_UNASKED);
    expect(banner()).toHaveFocus();
  });

  test.each([["granted", Function], ["denied", undefined]])("needs no edge when the visitor has said %s", (said, gtag) => {
    localStorage.setItem(KEY, said);
    open();
    expect(window.fetch).not.toHaveBeenCalled();
    expect(banner()).toBeNull();
    expect(window.gtag?.constructor).toBe(gtag);
  });
});

// After a no that page is cut off from Google for good, see analytics.js.
test("a yes after a no loads the page anew, and only the one it was given on", () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { ...window.location, hostname: "localhost", origin: "http://localhost:3000", reload });
  try {
    edgeSays(MAY_COUNT_UNASKED);
    open();
    fireEvent.click(button(en.footer.cookies));
    fireEvent.click(button("Decline"));
    localStorage.setItem(KEY, "granted");
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: KEY })); });
    expect(reload).not.toHaveBeenCalled();

    fireEvent.click(button(en.footer.cookies));
    fireEvent.click(button("Accept"));
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("the link in the footer", () => {
  test("moves a keyboard to the question and back to itself", () => {
    localStorage.setItem(KEY, "granted");
    open();
    const link = button(en.footer.cookies);
    link.focus();
    fireEvent.click(link);
    expect(banner()).toHaveFocus();
    expect(banner()).toHaveAccessibleDescription(expect.stringContaining(en.consent.question));
    fireEvent.click(button("Decline"));
    expect(link).toHaveFocus();
  });

  test("moves it there a second time while the question is still open", () => {
    open();
    const link = button(en.footer.cookies);
    link.focus();
    fireEvent.click(link);
    link.focus();
    fireEvent.click(link);
    expect(banner()).toHaveFocus();
  });
});

// A question that opens by itself must not take the keyboard away from a page
// somebody has started to use.
test("the question does not take focus when it appears by itself", () => {
  open();
  expect(document.body).toHaveFocus();
});

// The cookies would come back from the tab that goes on counting.
test("an answer given in another tab holds here as well", async () => {
  localStorage.setItem(KEY, "granted");
  open();
  expect(window.gtag).toBeInstanceOf(Function);
  localStorage.setItem(KEY, "denied");
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: "denied" })); });
  await waitFor(() => expect(window.gtag).toBeUndefined());
  expect(banner()).toBeNull();
});

test.each([["granted", true], ["denied", false]])("a question that is open closes when another tab has answered: %s", (said, isCounted) => {
  edgeSays(MUST_ASK);
  open();
  expect(banner()).toBeInTheDocument();
  localStorage.setItem(KEY, said);
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: said })); });
  expect(banner()).toBeNull();
  expect(Boolean(window.gtag)).toBe(isCounted);
});

test("the question is back when the whole storage was wiped in another tab", () => {
  edgeSays(MUST_ASK);
  localStorage.setItem(KEY, "granted");
  open();
  localStorage.clear();
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: null })); });
  expect(banner()).toBeInTheDocument();
  expect(window.gtag).toBeUndefined();
});

// Back shows it again as it was. Chrome tells it then what was stored meanwhile,
// Safari and Firefox do not.
test("an answer given while the page lay in the browser's memory holds as well", () => {
  localStorage.setItem(KEY, "granted");
  open();
  localStorage.setItem(KEY, "denied");
  act(() => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
  expect(window.gtag).toBeUndefined();
  expect(window["ga-disable-G-45MK19MZZS"]).toBe(true);
});
