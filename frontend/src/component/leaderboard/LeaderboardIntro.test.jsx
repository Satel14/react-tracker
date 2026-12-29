import React from "react";
import { afterEach, expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import LeaderboardStatic from "./LeaderboardIntro";
import en from "../../Language/en.json";
import ua from "../../Language/ua.json";

afterEach(() => {
  setTranslations({});
  setDefaultLanguage("en");
});

test.each([["en", "/ranks"], ["ua", "/ua/ranks"]])("the page's links lead to the guide in %s", (language, path) => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage(language);
  render(<MemoryRouter><LeaderboardStatic /></MemoryRouter>);
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([path, path]);
});
