import React from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";

// The dictionary is a separate download, which takes a while on a busy machine.
const PATIENT = { timeout: 10_000 };

const render = vi.fn();
vi.mock("react-dom/client", () => ({ createRoot: () => ({ render }) }));
vi.mock("./router/RouterLayout", () => ({ default: () => null }));

beforeEach(() => {
  vi.resetModules();
  render.mockReset();
  localStorage.clear();
  document.body.innerHTML = '<div id="root">static page</div>';
  document.documentElement.lang = "en";
});

test("a visitor who reads Ukrainian never gets an English first frame", async () => {
  localStorage.setItem("lang", "ua");
  let shown;
  render.mockImplementation(async () => {
    const { t } = await import("react-switch-lang");
    shown = [t("menu.help"), document.documentElement.lang];
  });

  await import("./index");
  await waitFor(() => expect(shown).toEqual(["Допомога", "uk"]), PATIENT);
}, 20_000);

test("the first render waits for the stylesheet", async () => {
  document.head.innerHTML = '<link rel="preload" as="style" href="/assets/index-abc.css">';
  await import("./index");
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  expect(render).not.toHaveBeenCalled();
  document.head.firstChild.dispatchEvent(new Event("error"));
  await waitFor(() => expect(render).toHaveBeenCalledTimes(1), PATIENT);
  document.head.innerHTML = "";
}, 20_000);

// jsdom restores no scroll positions, so the switch itself is what can be held
// here: with transitions on, Back lands in the wrong place in a real browser.
test("the router swaps pages at once, not in a transition", async () => {
  await import("./index");
  await waitFor(() => expect(render).toHaveBeenCalledTimes(1), PATIENT);
  const strict = render.mock.calls[0][0];
  const router = React.Children.toArray(strict.props.children).find((child) => child.type === BrowserRouter);
  expect(router.props.useTransitions).toBe(false);
}, 20_000);
