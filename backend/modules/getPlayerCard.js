const path = require("node:path");
const { Resvg } = require("@resvg/resvg-js");
const { parsePlayerRank } = require("./getPlayerRank");
const { getStalePlayerData } = require("./playerRank/state");
const { resolveShard } = require("./playerRank/platform");

const cardCache = new Map();
const inFlight = new Map();
// As long as an answer with a part missing is kept, so that a card drawn without
// the rank soon gets it.
const CARD_TTL = 2 * 60 * 1000;
const CACHE_LIMIT = 100;

// Its own two weights of Inter: what fonts a host has, and whether it has any,
// differs from server to server.
const FONT = {
  fontFiles: ["Inter-600.ttf", "Inter-800.ttf"].map((file) => path.join(__dirname, "..", "assets", "fonts", file)),
  loadSystemFonts: false,
  defaultFontFamily: "Inter",
};

const TIER_COLOR = {
  bronze: "#cd7f32",
  silver: "#c0c0c0",
  gold: "#fde82b",
  platinum: "#78e6e6",
  // Between platinum's cyan and diamond's blue, which is where the tier sits on
  // the ladder. Missing entirely until now, so every Crystal player's share card
  // came out in the fallback accent green.
  crystal: "#a8dcff",
  diamond: "#78b4ff",
  master: "#dc6ee6",
  grandmaster: "#dc6ee6",
  survivor: "#ffdc64",
  top500: "#ffdc64",
};

function escapeXml(text) {
  if (text === null || text === undefined) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function trimCache() {
  while (cardCache.size > CACHE_LIMIT) {
    const oldest = cardCache.keys().next().value;
    if (!oldest) break;
    cardCache.delete(oldest);
  }
}

// How wide Inter's bold characters are, in parts of the font size, rounded up.
const COLUMN_WIDTH = 270;
const NUMBER_SIZE = 84;
const emOf = (char) => (/\d/.test(char) ? 0.7 : char === "%" ? 1.03 : 0.36);
const sizeFor = (text) => (COLUMN_WIDTH - 20) / [...text].reduce((sum, char) => sum + emOf(char), 0);

function buildSvg(player) {
  const platformInfo = player?.platformInfo || {};
  const stats = player?.segments?.[0]?.stats || {};
  const rankedInfo = player?.season?.rankedInfo || null;

  const nickname = escapeXml(platformInfo.platformUserHandle || "Unknown");
  const platform = escapeXml((platformInfo.platformSlug || "steam").toUpperCase());
  const isRankKnown = rankedInfo || !player?.unanswered?.includes("ranked");
  const rankLabel = isRankKnown ? escapeXml(rankedInfo?.label || "Unranked") : null;
  const tierKey = String(rankedInfo?.tier || "").toLowerCase();
  const tierColor = TIER_COLOR[tierKey] || "#78f7a8";
  const rp = Number(rankedInfo?.currentRankPoint);
  const rpLabel = Number.isFinite(rp) ? rp.toLocaleString("en-US") : null;

  const numbers = [
    { label: "K/D", text: stats?.kd?.displayValue || "0" },
    { label: "WIN %", text: stats?.wlPercentage?.displayValue || "0%", color: tierColor },
    { label: "AVG DMG", text: stats?.avgDamage?.displayValue || "0" },
    { label: "MATCHES", text: stats?.matchesPlayed?.displayValue || "0" },
  ];
  const numberSize = Math.floor(Math.min(NUMBER_SIZE, ...numbers.map(({ text }) => sizeFor(text))));

  const W = 1200;
  const H = 630;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0c1220" />
      <stop offset="100%" stop-color="#020409" />
    </linearGradient>
    <radialGradient id="glow" cx="22%" cy="28%" r="40%">
      <stop offset="0%" stop-color="${tierColor}" stop-opacity="0.28" />
      <stop offset="100%" stop-color="${tierColor}" stop-opacity="0" />
    </radialGradient>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#bg)" />
  <rect width="${W}" height="${H}" fill="url(#glow)" />

  <rect x="20" y="20" width="${W - 40}" height="${H - 40}" rx="22"
    fill="none" stroke="${tierColor}" stroke-opacity="0.5" stroke-width="2" />

  <text x="60" y="100" font-family="Inter" font-size="48" fill="#ffffff" font-weight="800" letter-spacing="1">
    ${nickname}
  </text>

  <text x="60" y="148" font-family="Inter" font-size="24" fill="${tierColor}" font-weight="600" letter-spacing="3">
    ${[platform, rankLabel, rpLabel && `${rpLabel} RP`].filter(Boolean).join(" - ")}
  </text>

  <line x1="60" y1="190" x2="${W - 60}" y2="190" stroke="${tierColor}" stroke-opacity="0.3" stroke-width="2" />

${numbers.map(({ label, text, color = "#ffffff" }, column) => `  <g transform="translate(${60 + column * COLUMN_WIDTH}, 240)">
    <text font-family="Inter" font-size="18" fill="#9da1bf" letter-spacing="3" font-weight="600">${label}</text>
    <text y="80" font-family="Inter" font-size="${numberSize}" fill="${color}" font-weight="800">${escapeXml(text)}</text>
  </g>`).join("\n\n")}

  <text x="60" y="372" font-family="Inter" font-size="18" fill="#9da1bf" font-weight="600" letter-spacing="1">
    Normal matches, all seasons
  </text>

  <text x="60" y="${H - 50}" font-family="Inter" font-size="20" fill="#6a6e88" letter-spacing="3" font-weight="600">
    PUBG TRACKER
  </text>

  <text x="${W - 60}" y="${H - 50}" font-family="Inter" font-size="16" fill="#6a6e88" letter-spacing="2" font-weight="600" text-anchor="end">
    www.pubgtracker.top
  </text>
</svg>`;
}

const notFound = () => Object.assign(new Error("Player not found"), { status: 404 });

function drawCard(player) {
  if (!player?.platformInfo) throw notFound();

  const svg = buildSvg(player);
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: 1200 },
    background: "rgba(0, 0, 0, 0)",
    font: FONT,
  });
  return resvg.render().asPng();
}

const buildCardPng = async ({ platform, gameId }) =>
  drawCard((await parsePlayerRank(platform, gameId, {}))?.data);

// With onlyKnown the card is drawn from what an earlier lookup left in memory,
// and PUBG is not asked. Its numbers may be old, so nobody else gets that card.
async function getPlayerCard({ platform, gameId, onlyKnown = false }) {
  const cacheKey = `${platform}:${gameId}`;
  const cached = cardCache.get(cacheKey);
  if (cached && (onlyKnown || !cached.fromMemory) && Date.now() - cached.timestamp < CARD_TTL) {
    return cached.buffer;
  }

  const inFlightRequest = inFlight.get(cacheKey);
  if (inFlightRequest) return inFlightRequest;

  const known = onlyKnown ? getStalePlayerData(`${resolveShard(platform)}:${gameId}:current`) : null;
  if (onlyKnown && !known) throw notFound();

  // Deferred, because drawing alone never waits: the entry below has to be in
  // place before the clean-up runs.
  const run = Promise.resolve().then(async () => {
    try {
      const buffer = known ? drawCard(known.data) : await buildCardPng({ platform, gameId });
      cardCache.set(cacheKey, { buffer, timestamp: Date.now(), fromMemory: Boolean(known) });
      trimCache();
      return buffer;
    } finally {
      inFlight.delete(cacheKey);
    }
  });

  inFlight.set(cacheKey, run);
  return run;
}

module.exports = {
  getPlayerCard,
  buildCardPng,
};
