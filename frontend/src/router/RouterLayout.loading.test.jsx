import React, { lazy } from "react";
import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import RouterLayout from "./RouterLayout";

vi.mock("./routes", () => ({
  default: [
    { path: "/slow", component: lazy(() => new Promise(() => {})) },
    { path: "/here", component: () => <h1>page</h1> },
  ],
}));

// Not `?raw`: the test settings replace every stylesheet with an empty one.
const scss = readFileSync("src/style/style.scss", "utf8");

// Under the spinner the footer stands in the first screen, and a page longer than
// that pushes it out again. jsdom has no layout to show it, so this only holds
// the rule in the stylesheet to the markup it was written for.
test("the footer is out of sight while a page is loading, and only then", () => {
  const rule = /^\s*(\S.*\.footer) \{\s*visibility: hidden;/m.exec(scss);
  expect(rule, "no rule hides the footer").not.toBeNull();

  const isHidden = (path) => {
    const { container, unmount } = render(
      <MemoryRouter initialEntries={[path]}><RouterLayout /></MemoryRouter>
    );
    const hidden = container.querySelector("footer").matches(rule[1]);
    unmount();
    return hidden;
  };
  expect(isHidden("/slow")).toBe(true);
  expect(isHidden("/here")).toBe(false);
});
