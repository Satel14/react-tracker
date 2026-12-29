const fs = require("fs/promises");
const path = require("path");

const DEFAULT_FILE = path.join(__dirname, "..", "json", "heatmap-points.json");
const DEFAULT_MAX_MATCHES = 60;
// One entry is a player on one map. The whole file is read and written each time.
const DEFAULT_MAX_ENTRIES = 500;
let mutationQueue = Promise.resolve();

function enqueueMutation(task) {
  const run = mutationQueue.then(task, task);
  mutationQueue = run.catch(() => {});
  return run;
}

function aggregateKey({ shard, accountId, playerName, rawMapName }) {
  const who = accountId || playerName || "unknown";
  return `${shard || "steam"}:${who}:${rawMapName || "unknown"}`;
}

async function readStore(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    if (!raw || !raw.trim()) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

async function writeStore(filePath, store) {
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(store), "utf8");
  } catch (e) {
    console.log(`[HEATMAP] Failed to write store: ${e.message}`);
  }
}

const matchesIn = (store, key) => (Array.isArray(store[key]?.matches) ? store[key].matches : []);
const hasPoints = (points) => ["drop", "kill", "death"].some((layer) => points?.[layer]?.length);

// matches: [{ key, matchId, points }]. One that is stored already, or has nothing
// to show, costs no write.
function addMatchPoints({ matches, filePath = DEFAULT_FILE, maxMatches = DEFAULT_MAX_MATCHES, maxEntries = DEFAULT_MAX_ENTRIES }) {
  return enqueueMutation(async () => {
    const worthy = matches.filter(({ key, matchId, points }) => key && matchId && hasPoints(points));
    if (!worthy.length) return;

    const store = await readStore(filePath);
    let changed = false;
    for (const { key, matchId, points } of worthy) {
      const known = matchesIn(store, key);
      if (known.some((m) => m?.matchId === matchId)) continue;
      const { drop = [], kill = [], death = [] } = points;
      // Out and in again, so the entries nobody adds to are the first to go.
      delete store[key];
      store[key] = { matches: [...known, { matchId, drop, kill, death }].slice(-maxMatches) };
      changed = true;
    }
    if (!changed) return;

    for (const key of Object.keys(store).slice(0, -maxEntries)) delete store[key];
    await writeStore(filePath, store);
  });
}

function getAggregate({ key, filePath = DEFAULT_FILE }) {
  return enqueueMutation(async () => {
    const matches = matchesIn(await readStore(filePath), key).filter(Boolean);
    const all = (layer) => matches.flatMap((m) => (Array.isArray(m[layer]) ? m[layer] : []));
    return {
      layers: { drop: all("drop"), kill: all("kill"), death: all("death") },
      matchesCount: matches.length,
    };
  });
}

module.exports = { aggregateKey, addMatchPoints, getAggregate };
