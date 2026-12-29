import {
  FAVORITES_UPDATED_EVENT,
  addHistory,
  getFavorites,
  getFavoritesCount,
  getHistory,
  isFavorite,
  refreshFavorite,
  removeFavorite,
  savedNickname,
  toggleFavorite,
} from "./store";

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => vi.restoreAllMocks());

test("interleaved addHistory calls keep every write (no lost update)", async () => {
  await Promise.all([
    addHistory("steam", "alpha", "Alpha"),
    addHistory("steam", "bravo", "Bravo"),
    addHistory("steam", "charlie", "Charlie"),
  ]);

  const history = await getHistory();
  expect(Object.keys(history).sort()).toEqual([
    "steam:alpha",
    "steam:bravo",
    "steam:charlie",
  ]);
});

test("interleaved toggleFavorite calls keep every write (no lost update)", async () => {
  await Promise.all([
    toggleFavorite({ accountId: "account.alpha", nickname: "Alpha", platform: "steam" }),
    toggleFavorite({ accountId: "account.bravo", nickname: "Bravo", platform: "steam" }),
    toggleFavorite({ accountId: "account.charlie", nickname: "Charlie", platform: "steam" }),
  ]);

  const favorites = await getFavorites();
  expect(Object.keys(favorites).sort()).toEqual([
    "steam:account.alpha",
    "steam:account.bravo",
    "steam:account.charlie",
  ]);
});

test("the history keeps the five players looked at last", async () => {
  for (const name of ["One", "Two", "Three", "Four", "Five", "One", "Six"]) {
    await addHistory("steam", name, name);
  }
  expect(Object.keys(await getHistory())).toEqual([
    "steam:Three",
    "steam:Four",
    "steam:Five",
    "steam:One",
    "steam:Six",
  ]);
});

// A new season starts without a rank, and last season's badge must not stay.
test("the history shows the rank of the last look, also when there is none, and zero is a value", async () => {
  const entry = async () => (await getHistory())["steam:Neo"];
  await addHistory("steam", "Neo", "Neo", "/a.png", "/crystal-1.webp", "Crystal 1", 2990);
  await addHistory("steam", "Neo", "Neo", null, null, "Unranked", null);
  expect(await entry()).toMatchObject({ avatar: "/a.png", rankIconUrl: null, rankLabel: "Unranked", rating: null });
  await addHistory("steam", "Neo", "Neo", null, null, null, 0);
  expect((await entry()).rating).toBe(0);
});

describe("favourites", () => {
  const ID = "account.aaaabbbbccccddddeeeeffff00001111";
  const seed = (entries) => window.localStorage.setItem("favorites", JSON.stringify(entries));
  const stored = () => JSON.parse(window.localStorage.getItem("favorites"));
  const player = (accountId, nickname, platform = "steam") => ({ accountId, gameId: accountId, nickname, platform });
  // The shape written until now: the account id alone was the key.
  const old = (id, nickname, extra = {}) => ({
    id, gameId: id, accountId: id, nickname, platform: "steam", avatarUrl: null, addedAt: 7, ...extra,
  });

  test("one account saved from Steam and from Kakao is two entries", async () => {
    await toggleFavorite(player(ID, "Neo", "steam"));
    expect(await isFavorite(ID, "kakao")).toBe(false);
    expect((await toggleFavorite(player(ID, "Neo", "kakao"))).favorited).toBe(true);
    expect(await isFavorite(ID, "steam")).toBe(true);

    expect((await toggleFavorite(player(ID, "Neo", "kakao"))).favorited).toBe(false);
    expect(Object.keys(await getFavorites())).toEqual([`steam:${ID}`]);
    expect(await isFavorite(ID)).toBe(true);
    expect(await isFavorite(ID, "kakao")).toBe(false);
  });

  // Without the player's record PUBG's answer has the id in place of the name,
  // and the picture is made of its first letters.
  test("an answer without a name changes neither the name nor the picture", async () => {
    await toggleFavorite({ ...player(ID, "Neo"), avatarUrl: "/ne.svg" });
    expect(await refreshFavorite("steam", { platformUserId: ID, platformUserHandle: ID, avatarUrl: "/ac.svg" })).toBe(false);
    expect((await getFavorites())[`steam:${ID}`]).toMatchObject({ nickname: "Neo", avatarUrl: "/ne.svg" });
    expect(savedNickname("steam", ID)).toBe("Neo");
    expect(savedNickname("kakao", ID)).toBeNull();
  });

  test("xbl and xbox are the same slot", async () => {
    await toggleFavorite(player(ID, "Neo", "xbl"));
    expect(await isFavorite(ID, "xbox")).toBe(true);
    expect((await getFavorites())[`xbox:${ID}`].platform).toBe("xbox");
  });

  test("entries saved under the old key move to their platform once, with everything they held", async () => {
    seed({
      [ID]: old(ID, "Neo", { platform: "kakao", avatarUrl: "/a.png" }),
      Trinity: old("Trinity", "Trinity", { accountId: null, platform: "xbl", addedAt: 9 }),
    });
    const write = vi.spyOn(Storage.prototype, "setItem");

    const favorites = await getFavorites();

    expect(favorites).toEqual({
      [`kakao:${ID}`]: {
        id: `kakao:${ID}`, gameId: ID, accountId: ID, nickname: "Neo", platform: "kakao", avatarUrl: "/a.png", addedAt: 7,
      },
      "xbox:Trinity": {
        id: "xbox:Trinity", gameId: "Trinity", accountId: null, nickname: "Trinity", platform: "xbox", avatarUrl: null, addedAt: 9,
      },
    });
    expect(stored()).toEqual(favorites);
    await getFavorites();
    await getFavoritesCount();
    expect(write).toHaveBeenCalledTimes(1);
  });

  test("an account id is recognised wherever the entry carries it", async () => {
    seed({ [ID]: { id: ID, gameId: ID, nickname: "Neo", platform: "steam", addedAt: 7 } });
    expect((await getFavorites())[`steam:${ID}`].accountId).toBe(ID);
  });

  test("a player saved again by a tab with the old code stays one entry", async () => {
    await toggleFavorite(player(ID, "Neo"));
    seed({ ...stored(), [ID]: old(ID, "NewName") });
    const favorites = await getFavorites();
    expect(Object.keys(favorites)).toEqual([`steam:${ID}`]);
    expect(favorites[`steam:${ID}`].nickname).toBe("NewName");
  });

  const DAMAGED = { broken: null, number: 5, text: "Neo", list: [], nameless: { nickname: "Ghost" } };

  test("anything that is not a saved player is dropped by every function", async () => {
    seed({ ...DAMAGED, [ID]: old(ID, "Neo"), "account.bravo": old("account.bravo", "Bravo") });
    expect(Object.keys(await getFavorites())).toEqual([`steam:${ID}`, "steam:account.bravo"]);
    expect(await getFavoritesCount()).toBe(2);

    seed({ ...DAMAGED, ...stored() });
    const { removed, favorites } = await removeFavorite("steam:account.bravo");
    expect(removed).toBe(true);
    expect(Object.keys(favorites)).toEqual([`steam:${ID}`]);

    seed({ ...DAMAGED, ...stored() });
    expect(Object.keys((await removeFavorite("steam:nobody")).favorites)).toEqual([`steam:${ID}`]);

    seed({ ...DAMAGED, ...stored() });
    const added = await toggleFavorite(player("account.charlie", "Charlie"));
    expect(Object.keys(added.favorites)).toEqual([`steam:${ID}`, "steam:account.charlie"]);
  });

  test("odd values inside an entry come out as plain text", async () => {
    seed({ [ID]: old(ID, { first: "Neo" }, { platform: 5, avatarUrl: { url: "x" }, addedAt: "soon" }) });
    const [item] = Object.values(await getFavorites());
    expect(item).toMatchObject({ platform: "5", nickname: ID, avatarUrl: null, addedAt: 0 });
  });

  test("a full list refuses the next player instead of dropping the oldest", async () => {
    for (let i = 0; i < 50; i += 1) await toggleFavorite(player(`account.${i}`, `Friend${i}`));

    const refused = await toggleFavorite(player(ID, "Neo"));
    expect(refused).toMatchObject({ favorited: false, full: true, max: 50 });
    expect(await getFavoritesCount()).toBe(50);
    expect(await isFavorite("account.0", "steam")).toBe(true);
    expect(await isFavorite(ID, "steam")).toBe(false);

    expect((await toggleFavorite(player("account.0", "Friend0"))).favorited).toBe(false);
    const accepted = await toggleFavorite(player(ID, "Neo"));
    expect(accepted.favorited).toBe(true);
    expect(accepted.full).toBeUndefined();
  });

  describe("refreshFavorite", () => {
    const info = (extra = {}) => ({
      platformUserId: ID, platformUserHandle: "NewName", avatarUrl: "/new.png", ...extra,
    });
    let updates;
    const count = () => { updates += 1; };
    beforeEach(() => {
      updates = 0;
      seed({
        [`steam:${ID}`]: old(ID, "OldName", { id: `steam:${ID}`, avatarUrl: "/old.png" }),
        "steam:account.bravo": old("account.bravo", "Bravo", { id: "steam:account.bravo" }),
      });
      window.addEventListener(FAVORITES_UPDATED_EVENT, count);
    });
    afterEach(() => window.removeEventListener(FAVORITES_UPDATED_EVENT, count));

    test("gives a saved player the name and picture they have now", async () => {
      expect(await refreshFavorite("steam", info())).toBe(true);
      const favorites = await getFavorites();
      expect(favorites[`steam:${ID}`]).toMatchObject({ nickname: "NewName", avatarUrl: "/new.png", addedAt: 7 });
      expect(Object.keys(favorites)).toEqual([`steam:${ID}`, "steam:account.bravo"]);
      expect(updates).toBe(1);

      expect(await refreshFavorite("steam", info())).toBe(false);
      expect(updates).toBe(1);
    });

    test("never stores an account id as the name, nor forgets a picture", async () => {
      expect(await refreshFavorite("steam", info({ platformUserHandle: ID, avatarUrl: null }))).toBe(false);
      expect((await getFavorites())[`steam:${ID}`]).toMatchObject({ nickname: "OldName", avatarUrl: "/old.png" });
    });

    test.each([
      ["somebody who is not saved", ["steam", info({ platformUserId: "account.nobody" })]],
      ["the same account on a platform that is not saved", ["kakao", info()]],
      ["a profile that has not loaded", ["steam", undefined]],
      ["a profile without an id", ["steam", null]],
    ])("changes nothing for %s", async (_case, args) => {
      const before = window.localStorage.getItem("favorites");
      expect(await refreshFavorite(...args)).toBe(false);
      expect(window.localStorage.getItem("favorites")).toBe(before);
      expect(updates).toBe(0);
    });
  });
});

test("getHistory drops entries whose nickname and gameId are both account ids and persists the cleanup", async () => {
  const bogusKey = "steam:account.fa405e76bea343a59dc8bc4d3cece7a6";
  window.localStorage.setItem(
    "history",
    JSON.stringify({
      [bogusKey]: {
        id: bogusKey,
        gameId: "account.fa405e76bea343a59dc8bc4d3cece7a6",
        platform: "steam",
        nickname: "account.fa405e76bea343a59dc8bc4d3cece7a6",
        searchedAt: 1,
      },
      "steam:Neo": { id: "steam:Neo", gameId: "Neo", platform: "steam", nickname: "Neo", searchedAt: 2 },
    })
  );

  const history = await getHistory();

  expect(Object.keys(history)).toEqual(["steam:Neo"]);
  expect(JSON.parse(window.localStorage.getItem("history"))).not.toHaveProperty(bogusKey);
});

test("getHistory keeps entries whose gameId is a proper handle even when the nickname is account-like", async () => {
  window.localStorage.setItem(
    "history",
    JSON.stringify({
      "steam:Trinity": {
        id: "steam:Trinity",
        gameId: "Trinity",
        platform: "steam",
        nickname: "account.aaaabbbbccccddddeeeeffff00001111",
        searchedAt: 1,
      },
    })
  );

  const history = await getHistory();

  expect(Object.keys(history)).toEqual(["steam:Trinity"]);
  expect(JSON.parse(window.localStorage.getItem("history"))).toHaveProperty("steam:Trinity");
});
