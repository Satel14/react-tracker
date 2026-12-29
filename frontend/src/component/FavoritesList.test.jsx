import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { setTranslations, setDefaultLanguage, setLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import { toggleFavorite } from "../cookie/store";
import FavoritesList from "./FavoritesList";

const ACCOUNT_ID = "account.fa405e76bea343a59dc8bc4d3cece7a6";

setTranslations({ en, ua });
setDefaultLanguage("en");

const favorite = (id, nickname) => ({
  id,
  gameId: id,
  nickname,
  platform: "steam",
  avatarUrl: null,
  addedAt: 1,
});

const save = (entries) => window.localStorage.setItem("favorites", JSON.stringify(entries));

const Address = () => {
  const { pathname, search } = useLocation();
  return <output>{decodeURIComponent(pathname + search)}</output>;
};

const renderList = () =>
  render(
    <MemoryRouter initialEntries={["/favorites"]}>
      <Routes>
        <Route path="/favorites" element={<FavoritesList />} />
        <Route path="*" element={<Address />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  window.localStorage.clear();
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
});

test("opens a favourite by the stored account id, because the saved name may be an old one", async () => {
  window.localStorage.setItem(
    "favorites",
    JSON.stringify({
      [ACCOUNT_ID]: {
        id: ACCOUNT_ID,
        gameId: ACCOUNT_ID,
        accountId: ACCOUNT_ID,
        nickname: "Neo",
        platform: "steam",
        avatarUrl: null,
        addedAt: 1,
      },
    })
  );

  render(
    <MemoryRouter>
      <FavoritesList />
    </MemoryRouter>
  );

  const name = await screen.findByText("Neo");
  expect(name.closest("a")).toHaveAttribute("href", `/player/steam/${ACCOUNT_ID}`);
});

test("a favourite without an account id opens by its whole name", async () => {
  save({ "Neo#1234": { ...favorite("Neo#1234", "Neo#1234"), platform: "xbl" } });
  renderList();
  const name = await screen.findByText("Neo#1234");
  expect(name.closest("a")).toHaveAttribute("href", "/player/xbox/Neo%231234");
});

test("compares favourites by account id", async () => {
  const other = "account.00001111222233334444555566667777";
  save({ [ACCOUNT_ID]: favorite(ACCOUNT_ID, "Neo"), [other]: { ...favorite(other, "Trinity"), platform: "psn" } });
  renderList();
  await screen.findByText("Neo");
  fireEvent.click(screen.getByText("Compare mode"));
  fireEvent.click(screen.getByText("Neo").closest("button"));
  fireEvent.click(screen.getByText("Trinity").closest("button"));
  fireEvent.click(screen.getByText("Compare (2)"));
  expect(screen.getByText(`/compare?p1=steam:${ACCOUNT_ID}&p2=psn:${other}`)).toBeInTheDocument();
});

test("the Steam and the Kakao profile of one account are two cards", async () => {
  save({
    [`steam:${ACCOUNT_ID}`]: { ...favorite(ACCOUNT_ID, "Neo"), id: `steam:${ACCOUNT_ID}` },
    [`kakao:${ACCOUNT_ID}`]: { ...favorite(ACCOUNT_ID, "Neo"), id: `kakao:${ACCOUNT_ID}`, platform: "kakao" },
  });
  renderList();
  const cards = (await screen.findAllByText("Neo")).map((name) => name.closest("a").getAttribute("href"));
  expect(cards.sort()).toEqual([`/player/kakao/${ACCOUNT_ID}`, `/player/steam/${ACCOUNT_ID}`]);
});

test("one damaged entry does not take the list down, not even after a removal", async () => {
  save({ broken: null, alpha: favorite("alpha", "Alpha"), bravo: favorite("bravo", "Bravo") });
  renderList();
  await screen.findByText("Alpha");
  save({ broken: null, ...JSON.parse(window.localStorage.getItem("favorites")) });
  fireEvent.click(screen.getByText("Delete player"));
  await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "delete" })[0]));
  expect(screen.queryAllByText(/^(Alpha|Bravo)$/)).toHaveLength(1);
});

test("a list with players in it is never announced as empty, not even at first", async () => {
  save({ alpha: favorite("alpha", "Alpha") });
  const { container } = renderList();
  expect(container).toBeEmptyDOMElement();
  expect(await screen.findByText("Alpha")).toBeInTheDocument();
});

test("the player saved last comes first", async () => {
  const clock = vi.spyOn(Date, "now");
  try {
    for (const [index, name] of ["Alpha", "Bravo", "Charlie"].entries()) {
      clock.mockReturnValue(1000 + index);
      await toggleFavorite({ gameId: name, nickname: name, platform: "steam" });
    }
  } finally {
    clock.mockRestore();
  }
  renderList();
  expect((await screen.findAllByText(/^(Alpha|Bravo|Charlie)$/)).map((name) => name.textContent))
    .toEqual(["Charlie", "Bravo", "Alpha"]);
});

test("a favourite whose name was never known does not show its id", async () => {
  save({ [ACCOUNT_ID]: favorite(ACCOUNT_ID, ACCOUNT_ID) });
  renderList();
  expect(await screen.findByText(en.pages.favorites.nameless)).toBeInTheDocument();
  expect(screen.queryByText(ACCOUNT_ID)).not.toBeInTheDocument();
});

test.each([
  ["en", "Clean list", "Yes", "No"],
  ["ua", "Очистити список", "Так", "Ні"],
])("asks before clearing the list, in the page's language (%s)", async (lang, clear, yes, no) => {
  setLanguage(lang);
  try {
    save({ alpha: favorite("alpha", "Alpha") });
    renderList();
    await screen.findByText("Alpha");
    fireEvent.click(screen.getByText(clear));
    expect(await screen.findByRole("button", { name: no })).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: yes })));
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
  } finally {
    setLanguage("en");
  }
});

test("drops a compare selection whose favorite disappeared from storage", async () => {
  window.localStorage.setItem(
    "favorites",
    JSON.stringify({ alpha: favorite("alpha", "Alpha"), bravo: favorite("bravo", "Bravo") })
  );

  render(
    <MemoryRouter>
      <FavoritesList />
    </MemoryRouter>
  );

  await screen.findByText("Alpha");
  fireEvent.click(screen.getByText("Compare mode"));
  fireEvent.click(screen.getByText("Alpha").closest("button"));
  fireEvent.click(screen.getByText("Bravo").closest("button"));

  expect(screen.getByText("Compare (2)")).toBeInTheDocument();

  window.localStorage.setItem(
    "favorites",
    JSON.stringify({ bravo: favorite("bravo", "Bravo") })
  );
  await act(async () => {
    window.dispatchEvent(new Event("favorites:updated"));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
  expect(screen.queryByText("Compare (2)")).not.toBeInTheDocument();
});
