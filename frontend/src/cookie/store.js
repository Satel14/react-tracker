import { isAccountIdentifier, normalizePlatform, stripPlatformPrefix } from "../helpers/playerIdentity";
import { readStoredItem, writeStoredItem, removeStoredItem } from "../helpers/browserStorage";

const HISTORY_KEY = "history";
const FAVORITES_KEY = "favorites";
const RECENT_KEY = "recent";
const MAX_HISTORY_ITEMS = 5;
const MAX_FAVORITES_ITEMS = 50;
// Exported because the homepage reserves one skeleton row per item before the
// request lands, and that count has to be the one the list will actually hold.
export const MAX_RECENT_ITEMS = 10;
export const HISTORY_UPDATED_EVENT = "history:updated";
export const FAVORITES_UPDATED_EVENT = "favorites:updated";

function safeParseObject(raw) {
  if (typeof raw !== "string" || !raw.trim()) return {};

  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_e) {
    return {};
  }
}

function readObject(key) {
  return safeParseObject(readStoredItem(key));
}

function writeObject(key, value) {
  writeStoredItem(key, JSON.stringify(value));
  return value;
}

function emitFavoritesUpdated(favorites) {
  if (typeof window === "undefined") return;

  window.dispatchEvent(
    new CustomEvent(FAVORITES_UPDATED_EVENT, {
      detail: {
        count: Object.keys(favorites || {}).length,
        favorites: favorites || {},
      },
    })
  );
}

function emitHistoryUpdated(history) {
  if (typeof window === "undefined") return;

  window.dispatchEvent(
    new CustomEvent(HISTORY_UPDATED_EVENT, {
      detail: {
        count: Object.keys(history || {}).length,
        history: history || {},
      },
    })
  );
}

function getEntryId(platform, playerId) {
  const id = String(playerId || "").trim();
  if (!id) return null;
  return `${normalizePlatform(platform)}:${id}`;
}

const text = (value) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");

function normalizeFavorite(payload) {
  if (!payload || typeof payload !== "object") return null;

  const platform = normalizePlatform(text(payload.platform));
  const gameId = text(payload.gameId) || text(payload.accountId) || stripPlatformPrefix(text(payload.id), platform);
  const accountId = text(payload.accountId) || (isAccountIdentifier(gameId) ? gameId : null);
  const id = getEntryId(platform, accountId || gameId);
  if (!id) return null;

  return {
    id,
    gameId,
    accountId,
    nickname: text(payload.nickname) || gameId,
    platform,
    avatarUrl: text(payload.avatarUrl) || null,
    addedAt: Number(payload.addedAt) || 0,
  };
}

// The only way to read the list. Older entries are keyed by the account id
// alone: they move to `platform:id` here, once. Whatever is not a saved player
// is dropped, so one bad entry cannot take the whole page down.
function readFavorites() {
  const stored = readObject(FAVORITES_KEY);
  const favorites = {};
  Object.values(stored).forEach((entry) => {
    const item = normalizeFavorite(entry);
    if (item) favorites[item.id] = item;
  });

  if (Object.keys(stored).some((key) => !favorites[key])) writeObject(FAVORITES_KEY, favorites);
  return favorites;
}

function saveFavorites(favorites) {
  writeObject(FAVORITES_KEY, favorites);
  emitFavoritesUpdated(favorites);
  return favorites;
}

const isAccountOnlyHistoryEntry = (entry = {}) =>
  isAccountIdentifier(String(entry?.nickname || "")) &&
  (!entry?.gameId || isAccountIdentifier(String(entry.gameId)));

const cleanHistoryEntries = (history) => {
  const cleaned = {};
  let dropped = false;

  for (const [key, entry] of Object.entries(history)) {
    if (isAccountOnlyHistoryEntry(entry)) {
      dropped = true;
      continue;
    }
    cleaned[key] = entry;
  }

  return { cleaned, dropped };
};

// The same filtering getHistory does, with none of its cleanup write. Storage
// is synchronous, so a component can seed its first render from this rather
// than paint an empty column and fill it a tick later. It has to stay pure:
// this runs inside a useState initialiser, which strict mode double-invokes.
export const readHistory = () => cleanHistoryEntries(readObject(HISTORY_KEY)).cleaned;

export const getHistory = async () => {
  const { cleaned, dropped } = cleanHistoryEntries(readObject(HISTORY_KEY));

  if (dropped) {
    writeObject(HISTORY_KEY, cleaned);
    emitHistoryUpdated(cleaned);
  }

  return cleaned;
};

export const addHistory = async (
  platform,
  gameid,
  nickname,
  avatar,
  rankIconUrl = null,
  rankLabel = null,
  rankPoints = null
) => {
  const platformSlug = normalizePlatform(platform);
  const id = String(gameid || "").trim();
  const entryId = getEntryId(platformSlug, id);
  if (!entryId) return null;

  const history = readObject(HISTORY_KEY);
  const next = { ...history };
  const existing = next[entryId] || {};

  delete next[entryId];
  next[entryId] = {
    ...existing,
    id: entryId,
    gameId: id,
    platform: platformSlug,
    nickname: String(nickname || id).trim() || id,
    avatar: avatar || existing.avatar || null,
    // Nothing here means no rank: the page does not write one it does not know.
    rankIconUrl,
    rankLabel,
    rating: rankPoints,
    searchedAt: Date.now(),
  };

  const ids = Object.keys(next);
  while (ids.length > MAX_HISTORY_ITEMS) {
    const oldestKey = ids.shift();
    delete next[oldestKey];
  }

  writeObject(HISTORY_KEY, next);
  emitHistoryUpdated(next);
  return next[entryId];
};

// Unlike every other accessor here this one is synchronous: the home page seeds
// its first render from it, and an async getter would resolve only after the
// empty "N/A" state had already painted.
export const readCachedRecentSearches = () => {
  const cached = readObject(RECENT_KEY);
  return Array.isArray(cached.items) ? cached.items.slice(0, MAX_RECENT_ITEMS) : [];
};

export const cacheRecentSearches = async (items) => {
  if (!Array.isArray(items) || !items.length) return null;

  return writeObject(RECENT_KEY, {
    items: items.slice(0, MAX_RECENT_ITEMS),
    cachedAt: Date.now(),
  });
};

export const getFavorites = async () => readFavorites();

export const savedNickname = (platform, accountId) =>
  readFavorites()[getEntryId(platform, accountId)]?.nickname ?? null;

export const getFavoritesCount = async () => Object.keys(readFavorites()).length;

// Without a platform: saved from any of them.
export const isFavorite = async (id, platform) => {
  const favorites = readFavorites();
  if (platform) return Boolean(favorites[getEntryId(platform, id)]);
  return Object.values(favorites).some((item) => item.accountId === id || item.gameId === id);
};

export const removeFavorite = async (entryId) => {
  const favorites = readFavorites();
  if (!favorites[entryId]) return { removed: false, favorites };

  const next = { ...favorites };
  delete next[entryId];
  return { removed: true, favorites: saveFavorites(next) };
};

export const toggleFavorite = async (payload) => {
  const item = normalizeFavorite(payload);
  if (!item) return null;

  const favorites = readFavorites();
  if (favorites[item.id]) {
    const result = await removeFavorite(item.id);
    return { favorited: false, favorites: result.favorites, item };
  }
  if (Object.keys(favorites).length >= MAX_FAVORITES_ITEMS) {
    return { favorited: false, full: true, max: MAX_FAVORITES_ITEMS, favorites, item };
  }

  const added = { ...item, addedAt: Date.now() };
  return { favorited: true, favorites: saveFavorites({ ...favorites, [added.id]: added }), item: added };
};

// Takes the platformInfo of a profile that has just loaded: a saved player gets
// the name and picture they have now. An account id never replaces a name.
export const refreshFavorite = async (platform, platformInfo) => {
  const favorites = readFavorites();
  const saved = favorites[getEntryId(platform, platformInfo?.platformUserId)];
  if (!saved) return false;

  const handle = text(platformInfo.platformUserHandle);
  const isNamed = handle && !isAccountIdentifier(handle);
  const nickname = isNamed ? handle : saved.nickname;
  // The picture is drawn from the letters of the name.
  const avatarUrl = (isNamed && text(platformInfo.avatarUrl)) || saved.avatarUrl;
  if (nickname === saved.nickname && avatarUrl === saved.avatarUrl) return false;

  saveFavorites({ ...favorites, [saved.id]: { ...saved, nickname, avatarUrl } });
  return true;
};

export const clearFavorites = async () => {
  removeStoredItem(FAVORITES_KEY);
  emitFavoritesUpdated({});
};
