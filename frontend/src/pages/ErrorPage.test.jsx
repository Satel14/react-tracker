import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { setDefaultLanguage, setLanguage, setTranslations } from "react-switch-lang";
import ErrorPage from "./ErrorPage";
import en from "../Language/en.json";
import ua from "../Language/ua.json";

afterEach(() => setTranslations({}));

test("the not-found page returns to the homepage through the active router", () => {
  render(
    <MemoryRouter initialEntries={["/missing"]}>
      <Routes>
        <Route path="/" element={<h1>Home destination</h1>} />
        <Route path="*" element={<ErrorPage />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button"));
  expect(screen.getByRole("heading", { name: "Home destination" })).toBeInTheDocument();
});

test.each([["en", en, ua], ["ua", ua, en]])("the not-found page speaks one language at a time: %s", (language, words, others) => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  setLanguage(language);
  const { container } = render(<MemoryRouter><ErrorPage /></MemoryRouter>);

  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(words.pages.notFound.title);
  expect(screen.getByRole("button")).toHaveTextContent(words.pages.notFound.home);
  expect(container).toHaveTextContent(words.pages.notFound.text);
  for (const other of Object.values(others.pages.notFound)) expect(container).not.toHaveTextContent(other);
});
