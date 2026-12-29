import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import SetLanguage from "./SetLanguage";
import { applyLanguage } from "./dictionary";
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
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    applyLanguage("en");
  });

  // The pair that matters: a Ukrainian URL and an English preference. If the
  // stored value won, a visitor arriving from a Ukrainian search result would
  // watch the page flip to English under them.
  it("follows the URL when the URL names a language", async () => {
    localStorage.setItem("lang", "en");
    open("/ua/ranks");
    expect(await screen.findByText(/UA/)).toBeInTheDocument();
  });

  it("keeps the stored choice on a page that names none", async () => {
    localStorage.setItem("lang", "ua");
    open("/help");
    expect(await screen.findByText(/UA/)).toBeInTheDocument();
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
