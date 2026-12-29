import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { setTranslations, setDefaultLanguage } from "react-switch-lang";
import en from "../Language/en.json";
import ua from "../Language/ua.json";
import { getFavorites, toggleFavorite } from "../cookie/store";
import PlayerPage from "./PlayerPage";

const getPlayerData = vi.fn();
const notify = vi.fn();

vi.mock("../api/player", () => ({
  getPlayerData: (...args) => getPlayerData(...args),
  getPlayerReports: () => Promise.resolve({ data: null }),
  getPlayerExtras: () => Promise.resolve({ data: null }),
  locatePlayer: () => Promise.resolve({ data: null }),
}));
vi.mock("./MapsTab", () => ({ default: () => null }));
vi.mock("../component/Notification", () => ({ default: (...args) => notify(...args) }));

const ID = "account.fa405e76bea343a59dc8bc4d3cece7a6";
const { addFavorite: add, removeFavorite: remove } = en.other.words;

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

// The heart learns whether the player is saved a tick after the page appears.
const heart = async () => {
  await screen.findByRole("button", { name: /favorite/i });
  await settle();
  return screen.getByRole("button", { name: /favorite/i });
};

beforeEach(() => {
  setTranslations({ en, ua });
  setDefaultLanguage("en");
  window.localStorage.clear();
  getPlayerData.mockReset();
  notify.mockReset();
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  }));
  window.ResizeObserver = window.ResizeObserver || class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const answer = (handle, avatarUrl = null) => ({
  data: {
    data: {
      platformInfo: { platformUserId: ID, platformUserHandle: handle, avatarUrl },
      segments: [{ stats: {} }],
      seasons: [],
      matches: { items: [], summary: {} },
      profile: {},
    },
  },
});

const open = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/player/:platform/:gameId" element={<PlayerPage />} />
      </Routes>
    </MemoryRouter>
  );

const saved = (nickname, platform = "steam", accountId = ID) =>
  toggleFavorite({ accountId, gameId: accountId, nickname, platform, avatarUrl: "/old.png" });

test("a saved player who changed the name gets the new one, and no id reaches the history", async () => {
  await saved("OldName");
  getPlayerData.mockResolvedValue(answer("NewName", "/new.png"));
  open(`/player/steam/${ID}`);
  expect(await heart()).toHaveTextContent(remove);
  expect((await getFavorites())[`steam:${ID}`]).toMatchObject({ nickname: "NewName", avatarUrl: "/new.png" });
  const history = window.localStorage.getItem("history");
  expect(history).toContain("NewName");
  expect(history).not.toContain(ID);
});

test("the heart belongs to one platform: a Steam favourite can be saved from Kakao too", async () => {
  await saved("Neo");
  getPlayerData.mockResolvedValue(answer("Neo"));
  open("/player/kakao/Neo");
  const button = await heart();
  expect(button).toHaveTextContent(add);
  fireEvent.click(button);
  expect(await heart()).toHaveTextContent(remove);
  expect(Object.keys(await getFavorites())).toEqual([`steam:${ID}`, `kakao:${ID}`]);
});

test("a full list says so instead of quietly dropping somebody", async () => {
  for (let i = 0; i < 50; i += 1) await saved(`Friend${i}`, "steam", `account.${i}`);
  getPlayerData.mockResolvedValue(answer("Neo"));
  open("/player/steam/Neo");
  fireEvent.click(await heart());
  expect(await heart()).toHaveTextContent(add);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith(
    "warning",
    en.pages.favorites.fullTitle,
    "The list holds 50 players. Remove one to save another."
  );
  expect(Object.keys(await getFavorites())).toHaveLength(50);
});

test("a saved player that does not open is not announced by account id", async () => {
  getPlayerData.mockResolvedValue({ status: 200, message: "Rate Limit Reached" });
  const { container } = open(`/player/steam/${ID}`);
  expect(await screen.findByText(en.pages.playerError.rate_limit.title)).toBeInTheDocument();
  expect(container).not.toHaveTextContent(ID);
});

test("a name that was searched for is still shown when it does not open", async () => {
  getPlayerData.mockResolvedValue({ status: 200, message: "Rate Limit Reached" });
  open("/player/steam/Neo");
  expect(await screen.findByText("STEAM - Neo")).toBeInTheDocument();
});
