import { classifyPlayerError } from "./playerError";

const KINDS = ["not_found", "rate_limited", "busy", "unavailable"];

// Which text under pages.match.failure explains why an answer did not come;
// null when none fits. Takes a body without data or a thrown Error.
export const matchFailureKind = (failure) => {
  // The page stops waiting after 45 s, when the match is still being prepared.
  if (failure?.timeout) return "busy";
  if (failure?.status === 429) return "rate_limited";

  const body = failure?.payload ?? failure;
  if (KINDS.includes(body?.code)) return body.code;

  const { code } = classifyPlayerError(body?.message);
  if (code === "not_found") return "not_found";
  if (code === "rate_limit") return "rate_limited";
  if (failure instanceof Error && failure.status == null) return "network";
  return null;
};
