import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import en from "../Language/en.json";
import { MAY_COUNT_UNASKED } from "../helpers/consentRule";

const KEY = "analyticsConsent";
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
  test.each([
    ["the edge says so", () => edgeSays("ask-first")],
    ["the edge says nothing", () => {}],
    ["the browser cannot tell", () => vi.spyOn(performance, "getEntriesByType").mockReturnValue([])],
  ])("is asked, and nothing starts before the answer: %s", (_why, arrange) => {
    arrange();
    document.cookie = "_ga=from-an-earlier-visit; path=/";
    open();
    expect(banner()).toBeInTheDocument();
    expect(library()).toBeNull();
    expect(window.gtag).toBeUndefined();
    expect(document.cookie).toBe("");
  });

  // That button belonged to a text about search history and favourites.
  test("is asked again when they only accepted the old text", () => {
    localStorage.setItem("cookierulebro", "1");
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

  test("sees no question and is counted", () => {
    open();
    expect(banner()).toBeNull();
    expect(library()).not.toBeNull();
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
