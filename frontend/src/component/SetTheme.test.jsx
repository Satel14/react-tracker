import React from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import SetTheme from "./SetTheme";
import themes, { DEFAULT_THEME, savedTheme } from "./config/themes";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

const changeTheme = vi.fn();

beforeEach(() => {
  localStorage.clear();
  changeTheme.mockReset();
  window.App = { changeTheme };
  setTranslations({ en, ua });
  setDefaultLanguage("en");
});
afterEach(() => {
  delete window.App;
  setTranslations({});
  setDefaultLanguage("en");
});

const names = async () => (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
const marked = () => screen.getAllByRole("menuitem")
  .filter((item) => item.matches(".ant-dropdown-menu-item-selected[aria-current=true]"))
  .map((item) => item.textContent);

// The site was green and the menu said brown, for everyone who never chose.
test("shows the theme the page is really in on a first visit", () => {
  expect(savedTheme()).toBe(DEFAULT_THEME);
  render(<SetTheme />);
  expect(screen.getByRole("button", { name: "Color theme: Green" })).toBeInTheDocument();
});

test("shows the saved theme, and the default for one that no longer exists", () => {
  localStorage.setItem("theme", "red");
  const first = render(<SetTheme />);
  expect(screen.getByRole("button", { name: "Color theme: Red" })).toBeInTheDocument();
  first.unmount();
  localStorage.setItem("theme", "gone");
  render(<SetTheme />);
  expect(screen.getByRole("button", { name: "Color theme: Green" })).toBeInTheDocument();
});

test("every theme has a name to read, in both languages", async () => {
  const user = userEvent.setup();
  const first = render(<SetTheme />);
  await user.click(screen.getByRole("button"));
  const english = await names();
  expect(english).toHaveLength(Object.keys(themes).length);
  expect(new Set(english).size).toBe(english.length);
  expect(english.every(Boolean)).toBe(true);
  first.unmount();

  setLanguage("ua");
  render(<SetTheme />);
  await user.click(screen.getByRole("button"));
  expect(await names()).toEqual(Object.keys(themes).map((key) => ua.menu.themes[key]));
});

// The list opens with its first theme highlighted, which must not be the only
// sign in it.
test("marks the chosen theme in the list", async () => {
  const user = userEvent.setup();
  render(<SetTheme />);
  await user.click(screen.getByRole("button"));
  await names();
  expect(marked()).toEqual(["Green"]);

  await user.click(screen.getByRole("menuitem", { name: "Red" }));
  await user.click(screen.getByRole("button"));
  await vi.waitFor(() => expect(marked()).toEqual(["Red"]));
});

// Arrow keys need a layout, which jsdom has not got: the list opens on its first
// item, and that one is enough here.
test("can be opened and used from the keyboard", async () => {
  const user = userEvent.setup();
  render(<SetTheme />);
  await user.tab();
  const button = screen.getByRole("button");
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute("aria-expanded", "false");

  await user.keyboard("{Enter}");
  expect(button).toHaveAttribute("aria-expanded", "true");
  await vi.waitFor(() => expect(document.activeElement).toHaveTextContent("Peach"));
  // user-event leaves out the key code, which is all the list looks at.
  const goesOn = fireEvent.keyDown(document.activeElement, { key: "Enter", keyCode: 13 });
  // Or the browser would press the button with the same key and open it again.
  expect(goesOn).toBe(false);

  const [picked] = Object.keys(themes);
  expect(changeTheme).toHaveBeenLastCalledWith(picked);
  expect(localStorage.getItem("theme")).toBe(picked);
  // Not dropped on the page's first link.
  expect(button).toHaveFocus();
});
