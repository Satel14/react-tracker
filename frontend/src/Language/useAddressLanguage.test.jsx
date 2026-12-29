import React from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, useLocation, useNavigate } from "react-router-dom";

let useAddressLanguage, translate, dictionary, draws;

const load = async () => {
  vi.resetModules();
  ({ useAddressLanguage } = await import("./useAddressLanguage"));
  ({ translate } = await import("react-switch-lang"));
  dictionary = await import("./dictionary");
};

beforeEach(async () => {
  vi.doUnmock("./ua.json");
  localStorage.clear();
  document.documentElement.lang = "en";
  await load();
});

const mount = (path) => {
  draws = 0;
  const Heading = translate(({ t }) => {
    draws += 1;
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
};

const heading = () => screen.getByRole("heading").textContent;

test("a Ukrainian address waits for its dictionary instead of showing English", async () => {
  mount("/help");
  expect(heading()).toBe("Help");

  fireEvent.click(screen.getByText("ukrainian guide"));
  expect(screen.getByText("loading")).toBeInTheDocument();
  await act(() => dictionary.loadDictionary("ua"));
  expect(heading()).toBe("Допомога");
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

test("words that arrive after the reader has moved on do not touch the page they are on", async () => {
  mount("/help");
  fireEvent.click(screen.getByText("ukrainian guide"));
  expect(screen.getByText("loading")).toBeInTheDocument();
  fireEvent.click(screen.getByText("english guide"));
  expect(heading()).toBe("Help");

  await act(() => dictionary.loadDictionary("ua"));
  expect(dictionary.isReady("ua")).toBe(true);
  expect(heading()).toBe("Help");
  expect(document.documentElement.lang).toBe("en");
});

test("a new page asks again for words that were lost", async () => {
  vi.doMock("./ua.json", () => {
    throw new Error("offline");
  });
  await load();
  localStorage.setItem("lang", "ua");
  mount("/help");
  await act(() => dictionary.loadDictionary("ua"));
  expect(heading()).toBe("Help");

  vi.doMock("./ua.json", () => ({ default: { menu: { help: "Допомога" } } }));
  fireEvent.click(screen.getByText("ukrainian guide"));
  // Readable at once, and Ukrainian as soon as the words are there.
  expect(heading()).toBe("Help");
  await act(() => dictionary.loadDictionary("ua"));
  expect(heading()).toBe("Допомога");
});

// Some pages load their data again with every redraw.
test("words that are lost once more leave the page alone", async () => {
  vi.doMock("./ua.json", () => {
    throw new Error("offline");
  });
  await load();
  localStorage.setItem("lang", "ua");
  await dictionary.loadDictionary("ua");
  mount("/help");

  await act(() => dictionary.loadDictionary("ua"));
  expect(heading()).toBe("Help");
  expect(draws).toBe(1);
});
