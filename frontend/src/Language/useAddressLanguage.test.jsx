import React from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, useLocation, useNavigate } from "react-router-dom";

let useAddressLanguage, translate, dictionary;

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  document.documentElement.lang = "en";
  ({ useAddressLanguage } = await import("./useAddressLanguage"));
  ({ translate } = await import("react-switch-lang"));
  dictionary = await import("./dictionary");
});

const mount = (path) => {
  const seen = [];
  const Heading = translate(({ t }) => {
    seen.push(t("menu.help"));
    return <h1>{t("menu.help")}</h1>;
  });
  const App = () => {
    const { pathname } = useLocation();
    const navigate = useNavigate();
    const ready = useAddressLanguage(pathname);
    return (
      <>
        <Link to="/ua/ranks">ukrainian guide</Link>
        <Link to="/ranks">english guide</Link>
        <Link to="/help">help</Link>
        <button type="button" onClick={() => navigate(-1)}>back</button>
        {ready ? <Heading /> : <p>loading</p>}
      </>
    );
  };
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
  return seen;
};

const heading = () => screen.getByRole("heading").textContent;

test("a Ukrainian address waits for its dictionary instead of showing English", async () => {
  const seen = mount("/help");
  expect(heading()).toBe("Help");

  fireEvent.click(screen.getByText("ukrainian guide"));
  expect(screen.getByText("loading")).toBeInTheDocument();
  seen.length = 0;
  expect(await screen.findByRole("heading")).toHaveTextContent("Допомога");
  expect(document.documentElement.lang).toBe("uk");
});

test("the language stays while the reader walks through pages that name none", async () => {
  await dictionary.openLanguage("ua");
  mount("/ua/ranks");
  expect(heading()).toBe("Допомога");

  fireEvent.click(screen.getByText("help"));
  expect(heading()).toBe("Допомога");
  expect(document.documentElement.lang).toBe("uk");

  fireEvent.click(screen.getByText("english guide"));
  expect(heading()).toBe("Help");
  expect(document.documentElement.lang).toBe("en");

  act(() => screen.getByText("back").click());
  expect(heading()).toBe("Help");
});
