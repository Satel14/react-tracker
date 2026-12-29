import { beforeEach, expect, test, vi } from "vitest";
import { waitFor } from "@testing-library/react";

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
  await waitFor(() => expect(shown).toEqual(["Допомога", "uk"]));
});
