// A player who was killed and recalled carries `out`: [[diedAt, backAt], ...] in
// replay seconds. deathTime is only the death nobody came back from. Older
// payloads have no `out`.

const isTime = (value) => typeof value === "number" && Number.isFinite(value);

export const readOut = (out) =>
  (Array.isArray(out) ? out : [])
    .filter((pair) => Array.isArray(pair) && isTime(pair[0]) && isTime(pair[1]) && pair[1] > pair[0])
    .map(([from, to]) => [from, to])
    .sort((a, b) => a[0] - b[0]);

// The death that holds at t, or null while the player is in the match. The second
// of the death already counts: the scrubber stops at the last event of the match.
export const diedAt = (player, t) => {
  for (const [from, to] of player.out || []) if (t >= from && t < to) return from;
  return player.deathTime != null && t >= player.deathTime ? player.deathTime : null;
};

// When the life that t falls in began; -Infinity for the first one.
export const backSince = (player, t) => {
  let since = -Infinity;
  for (const [, to] of player.out || []) if (t >= to) since = Math.max(since, to);
  return since;
};
