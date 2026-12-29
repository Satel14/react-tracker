import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import Privacy from "./Privacy";
import { ROUTE_META } from "../helpers/routeMeta";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

const open = (path) => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage(path.startsWith("/ua/") ? "ua" : "en");
  return render(<MemoryRouter initialEntries={[path]}><Privacy /></MemoryRouter>);
};

afterEach(() => {
  setTranslations({});
  setDefaultLanguage("en");
});

const leaves = (node) => Object.values(node).flatMap((value) => (typeof value === "string" ? [value] : leaves(value)));

describe.each([["/privacy", en, "/ua/privacy"], ["/ua/privacy", ua, "/privacy"]])("%s", (path, dictionary, twin) => {
  test("shows every line of its text", () => {
    const { container } = open(path);
    const lines = leaves(dictionary.pages.privacy);
    expect(lines.length).toBeGreaterThan(20);
    for (const text of lines) expect(container.textContent, text.slice(0, 40)).toContain(text);
  });

  test("opens with the heading and the line the static page has", () => {
    open(path);
    const meta = ROUTE_META.find((route) => route.path === path);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(meta.h1);
    expect(screen.getByText(meta.intro)).toBeInTheDocument();
  });

  test("leads to the place to ask for removal, and to its other language", () => {
    open(path);
    const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links).toEqual([twin, "/bugreport"]);
  });
});
