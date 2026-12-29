// What PUBG did not answer. Unranked, "no matches" and zero are facts about a
// player; these are the places where the page has no fact to show.
export const didNotAnswer = (data, part) =>
  Array.isArray(data?.unanswered) && data.unanswered.includes(part);

export const gapsIn = (data) => (Array.isArray(data?.unanswered) ? data.unanswered.length : 0);

export const matchesNotLoaded = (data) => Math.max(0, Number(data?.matches?.missing) || 0);
