import { describe, it, test, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter, Link, MemoryRouter, useLocation } from "react-router-dom";
import SetLanguage from "./SetLanguage";
import { applyLanguage, loadDictionary } from "./dictionary";
import { useAddressLanguage } from "./useAddressLanguage";

// The switch inside the root that puts an address into its language.
const Shell = () => {
  const { pathname } = useLocation();
  useAddressLanguage(pathname);
  return (
    <>
      <SetLanguage />
      <output>{pathname}</output>
    </>
  );
};

const open = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Shell />
    </MemoryRouter>,
  );

const pick = async (language) => {
  fireEvent.click(screen.getByRole("button"));
  fireEvent.click(await screen.findByRole("menuitem", { name: language }));
};

describe("the language switch", () => {
  beforeAll(() => loadDictionary("ua"));
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    applyLanguage("en");
  });

  // The pair that matters: a Ukrainian URL and an English preference. If the
  // stored value won, a visitor arriving from a Ukrainian search result would
  // watch the page flip to English under them.
  it("follows the URL when the URL names a language", () => {
    localStorage.setItem("lang", "en");
    open("/ua/ranks");
    expect(screen.getByText(/UA/)).toBeInTheDocument();
  });

  it("keeps the stored choice on a page that names none", () => {
    localStorage.setItem("lang", "ua");
    open("/help");
    expect(screen.getByText(/UA/)).toBeInTheDocument();
  });

  it("is a button that says what it is and what is chosen", () => {
    open("/help");
    const button = screen.getByRole("button", { name: "Language: EN" });
    expect(button).toHaveAttribute("aria-haspopup", "menu");
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
  });

  it("marks the chosen language in the list", async () => {
    const marked = () => screen.getAllByRole("menuitem")
      .filter((item) => item.matches(".ant-dropdown-menu-item-selected[aria-current=true]"))
      .map((item) => item.textContent);
    localStorage.setItem("lang", "ua");
    open("/help");
    fireEvent.click(screen.getByRole("button"));
    await screen.findAllByRole("menuitem");
    expect(marked()).toEqual(["UA"]);

    fireEvent.click(screen.getByRole("menuitem", { name: "EN" }));
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(marked()).toEqual(["EN"]));
  });

  // As in SetTheme.test.jsx, and with the same two limits of jsdom.
  it("can be opened and used from the keyboard", async () => {
    localStorage.setItem("lang", "ua");
    const user = userEvent.setup();
    open("/help");
    await user.tab();
    const button = screen.getByRole("button");
    expect(button).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "EN" })).toHaveFocus());
    const goesOn = fireEvent.keyDown(document.activeElement, { key: "Enter", keyCode: 13 });
    // Or the browser would press the button with the same key and open it again.
    expect(goesOn).toBe(false);
    expect(button).toHaveFocus();
    await waitFor(() => expect(button).toHaveAccessibleName("Language: EN"));
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("moves to the twin of a page that has one, and remembers the choice", async () => {
    open("/ranks");
    await pick("UA");
    expect(await screen.findByText("/ua/ranks")).toBeInTheDocument();
    expect(await screen.findByText(/UA/, { selector: "button *" })).toBeInTheDocument();
    expect(localStorage.getItem("lang")).toBe("ua");
  });

  it("changes a page without a twin in place", async () => {
    open("/help");
    await pick("UA");
    expect(await screen.findByText(/UA/, { selector: "button *" })).toBeInTheDocument();
    expect(screen.getByText("/help")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("uk");
  });
});

// Picked on a slow connection, and then on to another page before the words
// have arrived.
test("a late dictionary does not turn an English page Ukrainian", async () => {
  vi.resetModules();
  let arrive;
  const words = new Promise((resolve) => { arrive = resolve; });
  vi.doMock("./ua.json", () => words);
  const { default: Switch } = await import("./SetLanguage");
  const { useAddressLanguage: useLanguage } = await import("./useAddressLanguage");
  const { loadDictionary: load } = await import("./dictionary");
  localStorage.clear();
  window.history.replaceState(null, "", "/help");
  const App = () => {
    useLanguage(useLocation().pathname);
    return <><Switch /><Link to="/ranks">english guide</Link></>;
  };
  render(<BrowserRouter><App /></BrowserRouter>);

  await pick("UA");
  fireEvent.click(screen.getByText("english guide"));
  await act(async () => {
    arrive({ default: { menu: { language: "Мова" } } });
    await load("ua");
  });
  expect(screen.getByRole("button", { name: "Language: EN" })).toBeInTheDocument();
  expect(document.documentElement.lang).toBe("en");
  window.history.replaceState(null, "", "/");
});
