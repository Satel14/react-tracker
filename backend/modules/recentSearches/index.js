const fileStore = require("./fileStore");
const pgStore = require("./pgStore");
const { MAX_RECENT_SEARCHES, normalizeRecentEntry } = require("./normalize");

// This process is the only writer, so the list lives here and the store is a
// copy for the next start. It is read again now and then for what the previous
// instance still wrote while a deploy had both running.
const RELOAD_AFTER_MS = 6 * 60 * 60 * 1000;
const RETRY_AFTER_MS = 60 * 1000;
// An unchanged entry is written again this rarely: every write wakes Postgres.
const REWRITE_AFTER_MS = 60 * 60 * 1000;
const VISIBLE_FIELDS = ["nickname", "avatar", "rankIconUrl", "rankLabel", "rating"];

let items; // newest first: { entry, storedAt }
let loading;
let askedOnce;
let nextLoadAt;
const writes = new Set();

function reset() {
  items = [];
  loading = null;
  askedOnce = false;
  nextLoadAt = 0;
}

reset();

const getStore = () => (pgStore.isConfigured() ? pgStore : fileStore);
const looksTheSame = (a, b) => VISIBLE_FIELDS.every((field) => a[field] === b[field]);

function merge(entries) {
  const byId = new Map(entries.map((entry) => [entry.id, { entry, storedAt: entry.searchedAt }]));
  for (const item of items) {
    const stored = byId.get(item.entry.id);
    if (!stored || stored.entry.searchedAt <= item.entry.searchedAt) byId.set(item.entry.id, item);
  }
  items = [...byId.values()]
    .sort((a, b) => b.entry.searchedAt - a.entry.searchedAt)
    .slice(0, MAX_RECENT_SEARCHES);
}

// A failed read changes nothing in the list: an old list beats an empty one.
async function load() {
  nextLoadAt = Date.now() + RELOAD_AFTER_MS;
  try {
    merge(await getStore().getRecentSearches(MAX_RECENT_SEARCHES));
  } catch (_e) {
    nextLoadAt = Date.now() + RETRY_AFTER_MS;
  }
  askedOnce = true;
}

async function getRecentSearches(limit = 10) {
  if (!loading && Date.now() >= nextLoadAt) loading = load().finally(() => { loading = null; });
  if (loading && (!askedOnce || !items.length)) await loading;
  return items.slice(0, limit).map((item) => item.entry);
}

// Listed at once. The promise is only about the stored copy and never rejects,
// so a lookup does not have to wait for it.
async function addRecentSearch(search) {
  const now = Date.now();
  const entry = normalizeRecentEntry({ ...search, searchedAt: now });
  if (!entry) return;

  const known = items.find((item) => item.entry.id === entry.id);
  const isStored = known && looksTheSame(known.entry, entry) && now - known.storedAt < REWRITE_AFTER_MS;
  const next = { entry, storedAt: isStored ? known.storedAt : now };
  items = [next, ...items.filter((item) => item !== known)].slice(0, MAX_RECENT_SEARCHES);
  if (isStored) return;

  const write = getStore()
    .addRecentSearch(entry, MAX_RECENT_SEARCHES)
    .catch(() => {
      const current = items.find((item) => item.entry.id === entry.id);
      if (current) current.storedAt = 0;
      // /healthz reports the failure until something succeeds.
      nextLoadAt = Math.min(nextLoadAt, Date.now() + RETRY_AFTER_MS);
    })
    .finally(() => writes.delete(write));
  writes.add(write);
  await write;
}

const flushRecentSearches = () => Promise.all(writes);

// Run at boot, so that the first visitor does not wait for the connection.
const warmRecentSearches = () => getRecentSearches();

module.exports = {
  addRecentSearch,
  getRecentSearches,
  flushRecentSearches,
  warmRecentSearches,
  __setRecentSearchesFile: (filePath) => {
    reset();
    return fileStore.__setRecentSearchesFile(filePath);
  },
  __setRecentSearchesPool: (nextPool) => {
    reset();
    return pgStore.__setRecentSearchesPool(nextPool);
  },
};
