const { parseSeasonNumber, toSeasonLabel } = require("./season");

// Up to this age an expired list is handed out while a new one loads. An older
// one may still call a season current that ended days ago, so that one waits.
const HAND_OUT_LIMIT_MS = 3 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 60 * 1000;

function createSeasonCatalogService({
  seasonCatalogCache,
  currentSeasonCacheDuration,
  doRequest,
  inFlightSeasonCatalogRequests = new Map(),
}) {
  async function fetchSeasonCatalog(shard) {
    const seasonsUrl = `https://api.pubg.com/shards/${shard}/seasons`;
    const seasonsData = await doRequest(seasonsUrl);

    const mappedSeasons = (seasonsData.data || [])
      .filter((season) => !(season.attributes && season.attributes.isOffseason))
      .map((season) => {
        const seasonNumber = parseSeasonNumber(season.id);
        return {
          id: season.id,
          label: toSeasonLabel(season.id),
          seasonNumber,
          isCurrentSeason: Boolean(season.attributes && season.attributes.isCurrentSeason),
        };
      })
      // The 2017 beta is on the list, but PUBG has no player data for it.
      .filter((season) => Number.isFinite(season.seasonNumber));

    const dedupBySeason = new Map();
    mappedSeasons.forEach((season) => {
      const key = season.seasonNumber;
      const existing = dedupBySeason.get(key);

      if (!existing) {
        dedupBySeason.set(key, season);
        return;
      }

      if (season.isCurrentSeason && !existing.isCurrentSeason) {
        dedupBySeason.set(key, season);
        return;
      }

      const seasonLooksCanonical = /-\d+$/.test(season.id);
      const existingLooksCanonical = /-\d+$/.test(existing.id);
      if (seasonLooksCanonical && !existingLooksCanonical) {
        dedupBySeason.set(key, season);
      }
    });

    const seasons = Array.from(dedupBySeason.values()).sort((a, b) => b.seasonNumber - a.seasonNumber);
    if (!seasons.length) throw new Error("PUBG sent an empty season list");

    const currentSeason = seasons.find((season) => season.isCurrentSeason) || seasons[0];
    return { seasons, currentSeasonId: currentSeason.id };
  }

  // Rejects only when there is no older list to fall back on.
  function refresh(shard, kept) {
    const inFlight = inFlightSeasonCatalogRequests.get(shard);
    if (inFlight) return inFlight;

    const run = (async () => {
      try {
        const data = await fetchSeasonCatalog(shard);
        const now = Date.now();
        seasonCatalogCache.set(shard, { data, fetchedAt: now, expiresAt: now + currentSeasonCacheDuration });
        return data;
      } catch (error) {
        if (!kept) throw error;
        console.log(`[PUBG] Keeping the older season list for ${shard}: ${error.message}`);
        seasonCatalogCache.set(shard, { ...kept, expiresAt: Date.now() + RETRY_AFTER_FAILURE_MS });
        return kept.data;
      } finally {
        inFlightSeasonCatalogRequests.delete(shard);
      }
    })();

    inFlightSeasonCatalogRequests.set(shard, run);
    return run;
  }

  async function getSeasonCatalog(shard) {
    const cached = seasonCatalogCache.get(shard);
    if (cached && Date.now() < cached.expiresAt) return cached.data;

    const refreshed = refresh(shard, cached);
    const recent = cached && Date.now() - cached.fetchedAt < HAND_OUT_LIMIT_MS;
    return recent ? cached.data : refreshed;
  }

  return {
    getSeasonCatalog,
  };
}

module.exports = {
  createSeasonCatalogService,
};
