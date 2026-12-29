import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { Link, MemoryRouter, useNavigate } from "react-router-dom";
import RouterLayout from "./RouterLayout";

vi.mock("./routes", () => ({
  default: [
    { path: "/list", component: () => <ListPage /> },
    { path: "/player/:id", component: () => <h1>player</h1> },
  ],
}));
vi.mock("../component/Navbar", () => ({ default: () => <nav /> }));
vi.mock("../component/Footer", () => ({ default: () => <footer /> }));
vi.mock("../component/CookieRule", () => ({ default: () => null }));

const ListPage = () => {
  const navigate = useNavigate();
  return (
    <>
      <Link to="/player/1">open player</Link>
      <Link to="/list?tier=gold">filter</Link>
      <Link to="/player/1#matches">open matches</Link>
      <button type="button" onClick={() => navigate(-1)}>back</button>
    </>
  );
};

let scrollTo;

beforeEach(() => {
  scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(() => {
  scrollTo.mockRestore();
  delete window.App;
});

const mount = (entries = ["/list"]) =>
  render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <RouterLayout />
    </MemoryRouter>
  );

test("a page opened by a link starts at its top", () => {
  mount();
  fireEvent.click(screen.getByText("open player"));
  expect(screen.getByRole("heading", { name: "player" })).toBeInTheDocument();
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith(0, 0);
});

// The browser has already put the old position back by then.
test("Back leaves the position to the browser", () => {
  mount(["/player/7", "/list"]);
  act(() => screen.getByText("back").click());
  expect(screen.getByRole("heading", { name: "player" })).toBeInTheDocument();
  expect(scrollTo).not.toHaveBeenCalled();
});

test("a filter in the address does not move the page", () => {
  mount();
  fireEvent.click(screen.getByText("filter"));
  expect(scrollTo).not.toHaveBeenCalled();
});

test("a link to a section leaves the position to that section", () => {
  mount();
  fireEvent.click(screen.getByText("open matches"));
  expect(scrollTo).not.toHaveBeenCalled();
});

// The address printed on every exported chart.
test("a visit that begins at a section shows that section, a reload keeps its place", () => {
  const scrollIntoView = vi.fn();
  const section = document.body.appendChild(Object.assign(document.createElement("div"), { id: "matches", scrollIntoView }));
  const loaded = vi.spyOn(performance, "getEntriesByType");
  try {
    loaded.mockReturnValue([{ type: "navigate" }]);
    mount(["/player/1#matches"]).unmount();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    for (const type of ["reload", "back_forward"]) {
      loaded.mockReturnValue([{ type }]);
      mount(["/player/1#matches"]).unmount();
    }
    loaded.mockReturnValue([{ type: "navigate" }]);
    mount(["/player/1#nowhere"]).unmount();
    mount(["/player/1"]).unmount();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  } finally {
    loaded.mockRestore();
    section.remove();
  }
});

// Without this a screen reader stays on a link that is no longer there and says
// nothing about the page having changed.
test("focus moves to the new page, and only then", () => {
  const { container } = mount();
  const main = container.querySelector("main");
  const focus = vi.spyOn(main, "focus");
  expect(document.activeElement).toBe(document.body);

  fireEvent.click(screen.getByText("open player"));
  expect(document.activeElement).toBe(main);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});
