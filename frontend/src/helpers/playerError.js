// What the server calls a failure, and what the pages call it.
const BY_ANSWER = {
  not_found: "not_found",
  rate_limited: "rate_limit",
  unavailable: "unavailable",
  busy: "busy",
  daily_limit: "daily_limit",
  error: "generic",
};

// 502 to 504 come from the host in front of the site's server, not from it.
const BY_STATUS = {
  422: "not_found",
  429: "rate_limit",
  502: "network",
  503: "network",
  504: "network",
};

const byMessage = (message) => {
  const lower = message.toLowerCase();
  if (lower.includes("not found")) return "not_found";
  if (lower.includes("rate limit")) return "rate_limit";
  if (lower.includes("private")) return "private";
  // "fetch failed" is Node's wording: the site answered, PUBG did not.
  if (lower === "fetch failed" || /pubg (api error|did not answer)/.test(lower)) return "unavailable";
  // Safari says "Load failed" where Chrome says "Failed to fetch".
  if (/network|fetch|load failed|timed out/.test(lower)) return "network";
  return "generic";
};

// Takes a message, an answer of the API or the error a request ended with.
export const classifyPlayerError = (input) => {
  const text = typeof input === "string" ? input : input?.message;
  const message = typeof text === "string" ? text : "";
  const code =
    BY_ANSWER[input?.code] ||
    BY_ANSWER[input?.payload?.code] ||
    (input?.timeout ? "network" : null) ||
    BY_STATUS[input?.status] ||
    byMessage(message);
  return { code, message: message || null };
};
