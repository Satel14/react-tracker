const { buildRankBadgeData, hasDivisions } = require("../playerRank/ranked");

function toNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toRank(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const perGame = (total, games) => (games > 0 ? Number((total / games).toFixed(6)) : null);

function mapLeaderboard(raw) {
  const included = Array.isArray(raw && raw.included) ? raw.included : [];
  return included
    .filter((item) => item && item.type === "player")
    .map((item) => {
      const attrs = item.attributes || {};
      const stats = attrs.stats || {};
      const tier = typeof stats.tier === "string" ? stats.tier : "";
      const subTier = stats.subTier != null && hasDivisions(tier) ? String(stats.subTier) : "";
      const badge = tier ? buildRankBadgeData(tier, subTier) : null;
      const games = toNum(stats.games);
      const wins = toNum(stats.wins);
      const kills = toNum(stats.kills);
      return {
        rank: toRank(attrs.rank),
        accountId: item.id || null,
        name: typeof attrs.name === "string" ? attrs.name : "",
        rankPoints: toNum(stats.rankPoints),
        tier,
        subTier,
        tierIconUrl: badge ? badge.iconUrl : null,
        tierIconFallbackUrl: badge ? badge.iconFallbackUrl : null,
        games,
        wins,
        winRatio: perGame(wins, games),
        kda: toNum(stats.kda),
        avgDamage: toNum(stats.averageDamage),
        avgRank: toNum(stats.averageRank),
        avgKills: perGame(kills, games),
        kills,
      };
    })
    .sort((a, b) => {
      const ra = a.rank === null ? Infinity : a.rank;
      const rb = b.rank === null ? Infinity : b.rank;
      return ra - rb;
    });
}

module.exports = { mapLeaderboard };
