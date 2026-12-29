function toNumberOrNull(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toPositiveIntOrNull(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.floor(parsed);
}

// A placement is 1-based, so ranked's literal 0 means "not reported" rather than
// a finish ahead of first place.
function toPlacementOrNull(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

function normalizeTierName(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized || null;
}

function normalizeSubTier(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  const asNumber = Number(raw);
  if (Number.isFinite(asNumber) && asNumber > 0) {
    return String(Math.floor(asNumber));
  }

  return raw;
}

function tierTitleCase(tier) {
  const normalized = normalizeTierName(tier);
  if (!normalized) return "Unranked";
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function toTierScore(tier, subTier) {
  const order = {
    unranked: 0,
    bronze: 10,
    silver: 20,
    gold: 30,
    platinum: 40,
    // "A new tier called Crystal will be added between Platinum and Diamond"
    // -- Dev Letter: Ranked Revamp, Season 36. Between, not above: scored at 55
    // it beat Diamond outright, and the division bonus below carried Crystal I
    // to 64, past Master's 60.
    crystal: 45,
    diamond: 50,
    master: 60,
    // Neither of these can come out of the PUBG API. Grandmaster was a tier in
    // the 2018 ranked beta and in nothing since; Top 500 was a reward layered on
    // Master and was removed in Season 36, when Survivor replaced it as the top
    // tier. Kept scored so an old cached payload still sorts sanely.
    grandmaster: 70,
    survivor: 75,
    top500: 80,
  };

  const normalizedTier = normalizeTierName(tier) || "unranked";
  const base = order[normalizedTier] || 0;
  const sub = toNumberOrNull(subTier);
  if (!sub) return base;

  // Higher division should produce slightly higher score (I > II > III ...)
  return base + Math.max(0, 10 - sub);
}

const LOCAL_PUBG_RANK_ICON_URLS = {
  unranked: "/images/ranks/opgg/unranked.webp",
  bronze: "/images/ranks/opgg/bronze-1.webp",
  silver: "/images/ranks/opgg/silver-1.webp",
  gold: "/images/ranks/opgg/gold-1.webp",
  platinum: "/images/ranks/opgg/platinum-1.webp",
  diamond: "/images/ranks/opgg/diamond-1.webp",
  elite: "/images/ranks/opgg/diamond-1.webp",
  crystal: "/images/ranks/opgg/crystal-1.webp",
  master: "/images/ranks/opgg/master-1.webp",
  grandmaster: "/images/ranks/opgg/survivor-1.webp",
  survivor: "/images/ranks/opgg/survivor-1.webp",
  top500: "/images/ranks/opgg/survivor-1.webp",
};

function toSubTierNumber(value) {
  const normalized = normalizeSubTier(value);
  if (!normalized) return null;

  const numeric = Number(normalized);
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.max(1, Math.min(5, Math.floor(numeric)));
  }

  const roman = normalized.toUpperCase();
  const romanMap = {
    I: 1,
    II: 2,
    III: 3,
    IV: 4,
    V: 5,
  };

  return romanMap[roman] || null;
}

function buildLocalOpggCompetitiveRankIconPath(tier, subTier) {
  const normalizedTier = normalizeTierName(tier) || "unranked";
  const withDivision = new Set(["bronze", "silver", "gold", "platinum", "diamond", "survivor"]);

  if (withDivision.has(normalizedTier)) {
    const subTierNumber = toSubTierNumber(subTier) || 1;
    return `/images/ranks/opgg/${normalizedTier}-${subTierNumber}.webp`;
  }

  if (normalizedTier === "crystal") {
    const subTierNumber = Math.min(toSubTierNumber(subTier) || 1, 4);
    return `/images/ranks/opgg/crystal-${subTierNumber}.webp`;
  }

  if (normalizedTier === "master") {
    return "/images/ranks/opgg/master-1.webp";
  }

  if (normalizedTier === "grandmaster") {
    return LOCAL_PUBG_RANK_ICON_URLS.grandmaster;
  }

  if (normalizedTier === "top500") {
    return LOCAL_PUBG_RANK_ICON_URLS.top500;
  }

  return "/images/ranks/opgg/unranked.webp";
}

function buildLocalRankIconUrl(tier) {
  const normalizedTier = normalizeTierName(tier) || "unranked";
  return LOCAL_PUBG_RANK_ICON_URLS[normalizedTier] || LOCAL_PUBG_RANK_ICON_URLS.unranked;
}

function buildRankBadgeData(tier, subTier) {
  const primary = buildLocalOpggCompetitiveRankIconPath(tier, subTier);
  const fallback = buildLocalRankIconUrl(tier);
  return {
    iconUrl: primary || fallback,
    iconFallbackUrl: fallback,
  };
}

// PUBG sends a "0" or a "1" beside these, but the game shows no division there.
const TIERS_WITHOUT_DIVISIONS = new Set(["unranked", "master", "grandmaster", "survivor", "top500"]);

const hasDivisions = (tier) => !TIERS_WITHOUT_DIVISIONS.has(normalizeTierName(tier) || "unranked");

function extractTierInfo(rawTier = null) {
  if (!rawTier || typeof rawTier !== "object") return null;
  const tier = normalizeTierName(rawTier.tier);
  const subTier = hasDivisions(tier) ? normalizeSubTier(rawTier.subTier) : null;
  if (!tier) return null;

  return {
    tier,
    subTier,
    label: subTier ? `${tierTitleCase(tier)} ${subTier}` : tierTitleCase(tier),
  };
}

function parseRankTitleString(value) {
  if (typeof value !== "string" || !value.trim()) return {};
  const raw = value.trim();

  const rankMatch = raw.match(/#\s*([0-9]+)/i);
  const topMatch = raw.match(/top\s*([0-9]+(?:\.[0-9]+)?)\s*%/i);

  return {
    leaderboardRank: rankMatch ? toPositiveIntOrNull(rankMatch[1]) : null,
    topPercentage: topMatch ? toNumberOrNull(topMatch[1]) : null,
  };
}

function normalizeTopPercentage(value, sourceKey = "") {
  const parsed = toNumberOrNull(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;

  const normalizedKey = String(sourceKey || "").toLowerCase();
  const likelyPercentile = normalizedKey.includes("percentile");
  if (likelyPercentile && parsed <= 1) {
    return Number((parsed * 100).toFixed(6));
  }

  return parsed;
}

function extractLeaderboardMeta(stats = {}) {
  const rankKeys = ["rank", "leaderboardRank", "currentRank", "rankPosition", "position"];
  const topKeys = ["topPercentage", "topPercent", "rankPercentile", "percentile", "rankPercentage"];
  const titleKeys = ["currentRankPointTitle", "rankPointTitle", "currentRankTitle", "rankTitle"];

  let leaderboardRank = null;
  let topPercentage = null;

  rankKeys.forEach((key) => {
    if (leaderboardRank !== null) return;
    const value = toPositiveIntOrNull(stats?.[key]);
    if (value !== null) leaderboardRank = value;
  });

  topKeys.forEach((key) => {
    if (topPercentage !== null) return;
    const value = normalizeTopPercentage(stats?.[key], key);
    if (value !== null) topPercentage = value;
  });

  titleKeys.forEach((key) => {
    const parsed = parseRankTitleString(stats?.[key]);
    if (leaderboardRank === null && Number.isFinite(parsed?.leaderboardRank)) {
      leaderboardRank = parsed.leaderboardRank;
    }
    if (topPercentage === null && Number.isFinite(parsed?.topPercentage)) {
      topPercentage = parsed.topPercentage;
    }
  });

  return {
    leaderboardRank,
    topPercentage,
  };
}

// Every mode has carried the same tier and RP since Season 36, so the tie goes
// to the mode the player plays, not to the one PUBG lists first.
const byRank = (a, b) => b.score - a.score || b.rounds - a.rounds;

function extractRankedInfo(rankedModeStats = {}) {
  const entries = Object.entries(rankedModeStats || {});
  if (!entries.length) return null;

  const modeSummaries = [];

  entries.forEach(([mode, stats]) => {
    const currentTier = extractTierInfo(stats?.currentTier);
    const bestTier = extractTierInfo(stats?.bestTier);
    const chosenTier = currentTier || bestTier;
    if (!chosenTier) return;

    const rankPoints = toNumberOrNull(stats?.currentRankPoint);
    const bestRankPoints = toNumberOrNull(stats?.bestRankPoint);
    const leaderboardMeta = extractLeaderboardMeta(stats);
    const score = toTierScore(chosenTier.tier, chosenTier.subTier) + (rankPoints || 0) / 10000;
    const rankBadge = buildRankBadgeData(chosenTier.tier, chosenTier.subTier);

    modeSummaries.push({
      mode,
      tier: chosenTier.tier,
      subTier: chosenTier.subTier,
      label: chosenTier.label,
      currentRankPoint: rankPoints,
      bestRankPoint: bestRankPoints,
      avgRank: toPlacementOrNull(stats?.avgRank),
      leaderboardRank: leaderboardMeta.leaderboardRank,
      topPercentage: leaderboardMeta.topPercentage,
      iconUrl: rankBadge.iconUrl,
      iconFallbackUrl: rankBadge.iconFallbackUrl,
      score,
      rounds: toNumberOrNull(stats?.roundsPlayed) || 0,
    });
  });

  modeSummaries.sort(byRank);
  const [best] = modeSummaries;
  if (!best) return null;

  return {
    tier: best.tier,
    subTier: best.subTier,
    label: best.label,
    mode: best.mode,
    currentRankPoint: best.currentRankPoint,
    bestRankPoint: best.bestRankPoint,
    avgRank: best.avgRank,
    leaderboardRank: best.leaderboardRank,
    topPercentage: best.topPercentage,
    iconUrl: best.iconUrl,
    iconFallbackUrl: best.iconFallbackUrl,
    byMode: modeSummaries.map(({ score: _score, rounds: _rounds, ...rest }) => rest),
  };
}

module.exports = {
  buildRankBadgeData,
  extractRankedInfo,
  hasDivisions,
};
