// What PUBG did not answer. Unranked, "no matches" and zero are facts about a
// player; these are the places where the page has no fact to show.
export const didNotAnswer = (data, part) =>
  Array.isArray(data?.unanswered) && data.unanswered.includes(part);

export const matchesNotLoaded = (data) => Math.max(0, Number(data?.matches?.missing) || 0);

const played = (data) => data?.season?.stats?.matchesPlayed?.value;
const rows = (data) => data?.matches?.items?.length || 0;

const losesMatches = (shown, next) =>
  rows(next) < rows(shown) && matchesNotLoaded(next) > matchesNotLoaded(shown);

// Whether an answer would cost the page something it shows. A thinner list of
// matches is worth it only when another one was played meanwhile.
export const takesAway = (shown, next) =>
  ["season", "ranked", "matches"].some((part) => didNotAnswer(next, part) && !didNotAnswer(shown, part)) ||
  (losesMatches(shown, next) && played(next) === played(shown));
