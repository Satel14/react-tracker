import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import { ROUTE_META } from "../helpers/routeMeta";
import FavoritesPage from "./Favorites";

setTranslations({ en, ua });
setDefaultLanguage("en");

beforeEach(() => window.localStorage.clear());
afterEach(() => setLanguage("en"));

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/favorites"]}>
      <Routes>
        <Route path="/favorites" element={<FavoritesPage />} />
        <Route path="/" element={<output>home page</output>} />
      </Routes>
    </MemoryRouter>
  );

test("has the same h1 as the static file, with players and without", async () => {
  const { h1 } = ROUTE_META.find((route) => route.path === "/favorites");
  const { unmount } = renderPage();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(h1);
  unmount();

  window.localStorage.setItem("favorites", JSON.stringify({ alpha: { gameId: "alpha", nickname: "Alpha" } }));
  renderPage();
  await screen.findByText("Alpha");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(h1);
  expect(screen.queryByRole("button", { name: en.pages.favorites.find })).not.toBeInTheDocument();
});

test.each([["en", en], ["ua", ua]])("an empty list says how to save a player and where to find one (%s)", async (lang, words) => {
  setLanguage(lang);
  renderPage();
  const find = await screen.findByRole("button", { name: words.pages.favorites.find });
  expect(screen.getByText((text) => text.includes(words.other.words.addFavorite))).toBeInTheDocument();
  fireEvent.click(find);
  expect(screen.getByText("home page")).toBeInTheDocument();
});
