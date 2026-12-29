import { classifyPlayerError } from "./playerError";

const KINDS = ["not_found", "rate_limit", "busy", "daily_limit", "unavailable", "network"];

// Which text under pages.match.failure explains why an answer did not come;
// null when none fits. Takes a body without data or a thrown Error.
export const matchFailureKind = (failure) => {
  // The page stops waiting after 45 s, when the match is still being prepared.
  if (failure?.timeout) return "busy";
  // Sent as not_found too, but the match itself is there.
  if (/no replay for this mode/i.test(failure?.message)) return "no_replay";
  const { code } = classifyPlayerError(failure);
  return KINDS.includes(code) ? code : null;
};
