import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MUST_ASK } from "../helpers/consentRule";

const ORIGIN = window.location.origin;
let RouterLayout, Router;

vi.mock("./routes", () => ({
  default: ["/", "/player/:platform/:gameId", "/overlay/:platform/:gameId"].map((path) => ({ path, component: () => <Page /> })),
}));
vi.mock("../component/Navbar", () => ({ default: () => <nav /> }));

const Page = () => {
  const navigate = Router.useNavigate();
  return (
    <>
      <Router.Link to="/player/steam/NickAlpha">alpha</Router.Link>
      <Router.Link to="/player/steam/NickBeta">beta</Router.Link>
      <button type="button" onClick={() => navigate("?tab=squad", { replace: true })}>squad tab</button>
      <button type="button" onClick={() => navigate(-1)}>back</button>
    </>
  );
};

beforeEach(async () => {
  vi.resetModules();
  localStorage.setItem("analyticsConsent", "granted");
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  Router = await import("react-router-dom");
  ({ default: RouterLayout } = await import("./RouterLayout"));
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.querySelector('script[src*="googletagmanager.com"]')?.remove();
  for (const name of ["gtag", "dataLayer", "App"]) delete window[name];
});

// The real root mounts in StrictMode, which runs every effect twice.
const open = (address) =>
  render(
    <React.StrictMode>
      <Router.MemoryRouter initialEntries={[address]}><RouterLayout /></Router.MemoryRouter>
    </React.StrictMode>
  );
const click = (text) => act(async () => { fireEvent.click(screen.getByText(text)); });

const views = () => {
  let address = "";
  return (window.dataLayer ?? []).flatMap(([command, first]) => {
    if (command === "set") address = first.page_location.replace(ORIGIN, "");
    return command === "event" && first === "page_view" ? [address] : [];
  });
};

test("every page is one view, the first and those opened inside the app", async () => {
  open("/");
  expect(views()).toEqual(["/"]);
  await click("alpha");
  await click("beta");
  await click("squad tab");
  await click("back");
  expect(views()).toEqual([
    "/", "/player/steam/:name", "/player/steam/:name", "/player/steam/:name?tab=squad", "/player/steam/:name",
  ]);
  expect(JSON.stringify(window.dataLayer)).not.toContain("Nick");
});

// At the end of the page a keyboard would reach it last.
test("the question comes before the navigation", () => {
  localStorage.clear();
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ serverTiming: [{ name: MUST_ASK }] }]);
  const { container } = open("/");
  const [first, second] = container.querySelectorAll(".site-cookie, nav");
  expect(first).toHaveClass("site-cookie");
  expect(second.tagName).toBe("NAV");
});

// It is a source in OBS that runs for hours, not somebody visiting the site.
test("the stream overlay is not counted at all", () => {
  open("/overlay/steam/NickAlpha");
  expect(window.dataLayer).toBeUndefined();
  expect(document.querySelector('script[src*="googletagmanager.com"]')).toBeNull();
});
