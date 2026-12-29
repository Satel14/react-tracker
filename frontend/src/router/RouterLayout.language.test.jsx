import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, useNavigate } from "react-router-dom";
import { translate } from "react-switch-lang";
import RouterLayout from "./RouterLayout";
import { loadDictionary } from "../Language/dictionary";

// The real root with its real header and dictionaries: the parts have tests of
// their own, and none of those notices when the root stops using them.
vi.mock("./routes", () => ({
  default: ["/ranks", "/ua/ranks"].map((path) => ({ path, component: () => <Guide /> })),
}));

const Guide = translate(({ t }) => {
  const navigate = useNavigate();
  return (
    <>
      <h1>{t("menu.help")}</h1>
      <Link to="/ua/ranks">read in Ukrainian</Link>
      <button type="button" onClick={() => navigate(-1)}>back</button>
    </>
  );
});

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  delete window.App;
});

const mount = () =>
  render(
    <MemoryRouter initialEntries={["/ranks"]} useTransitions={false}>
      <RouterLayout />
    </MemoryRouter>
  );

test("a page is in the language of its address, by link and by Back", async () => {
  mount();
  expect(screen.getByRole("heading", { name: "Help" })).toBeInTheDocument();
  expect(document.documentElement.lang).toBe("en");

  fireEvent.click(screen.getByText("read in Ukrainian"));
  // Nor is it shown in English while the words are on their way.
  expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  await act(() => loadDictionary("ua"));
  expect(screen.getByRole("heading", { name: "Допомога" })).toBeInTheDocument();
  expect(document.documentElement.lang).toBe("uk");

  fireEvent.click(screen.getByText("back"));
  expect(screen.getByRole("heading", { name: "Help" })).toBeInTheDocument();
  expect(document.documentElement.lang).toBe("en");
});
