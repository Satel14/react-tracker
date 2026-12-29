import React from "react";
import { render, fireEvent } from "@testing-library/react";
import { MemoryRouter, useNavigate, useLocation } from "react-router-dom";
import { useDocumentTitle } from "./useDocumentTitle";

const Probe = () => {
  useDocumentTitle(useLocation().pathname);
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate("/player/steam/PlayerB")}>b</button>
      <button type="button" onClick={() => navigate("/ranks")}>ranks</button>
      <button type="button" onClick={() => navigate("/no-such-page")}>nowhere</button>
    </>
  );
};

// The server titles the first page only; every visit after that is client-side
// and used to keep the first page's title -- one player's name on another
// player's profile.
test("the tab follows client-side navigation", () => {
  document.title = "PlayerA - PUBG stats, ranked RP and match history";
  const { getByText } = render(
    <MemoryRouter initialEntries={["/player/steam/PlayerA"]}>
      <Probe />
    </MemoryRouter>
  );
  expect(document.title).toBe("PlayerA - PUBG stats, ranked RP and match history");

  fireEvent.click(getByText("b"));
  expect(document.title).toBe("PlayerB - PUBG stats, ranked RP and match history");

  fireEvent.click(getByText("ranks"));
  expect(document.title).toMatch(/^PUBG Ranks in Order/);
});

// Safari shares and bookmarks the canonical address, so one left over from the
// first page sends a friend to the homepage instead of the player.
test("the canonical address follows client-side navigation", () => {
  document.head.innerHTML = '<link rel="canonical" href="https://www.pubgtracker.top/">';
  const canonicals = () => [...document.querySelectorAll('link[rel="canonical"]')].map((link) => link.getAttribute("href"));
  const { getByText } = render(
    <MemoryRouter initialEntries={["/"]}>
      <Probe />
    </MemoryRouter>
  );
  expect(canonicals()).toEqual(["https://www.pubgtracker.top/"]);

  fireEvent.click(getByText("b"));
  expect(canonicals()).toEqual(["https://www.pubgtracker.top/player/steam/PlayerB"]);

  // An address with no page behind it has none, and the next page gets one again.
  fireEvent.click(getByText("nowhere"));
  expect(canonicals()).toEqual([]);

  fireEvent.click(getByText("ranks"));
  expect(canonicals()).toEqual(["https://www.pubgtracker.top/ranks"]);
});
