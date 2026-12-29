const { isAccountIdentifier } = require("../playerIdentity");

// The name an account carries, or null for anything that is not one.
function usableName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  return name && !isAccountIdentifier(name) ? name : null;
}

function createPlayerNameService({ playerNameCache, nameCacheDuration }) {
  const maxAge = Number.isFinite(nameCacheDuration) ? nameCacheDuration : 0;

  function getCachedPlayerName(shard, accountId) {
    if (!accountId) return null;
    const key = `${shard}:${accountId}`;
    const cached = playerNameCache.get(key);
    if (!cached) return null;
    if (Date.now() - cached.timestamp > maxAge) {
      playerNameCache.delete(key);
      return null;
    }
    return usableName(cached.name);
  }

  function setCachedPlayerName(shard, accountId, playerName) {
    const name = usableName(playerName);
    if (!accountId || !name) return;
    playerNameCache.set(`${shard}:${accountId}`, { name, timestamp: Date.now() });
  }

  return { getCachedPlayerName, setCachedPlayerName };
}

module.exports = {
  createPlayerNameService,
  usableName,
};
