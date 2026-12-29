// A PUBG name holds sixteen characters at most, so this is the number of a
// Steam account and never a name to search.
const STEAM_ID = /^7656119\d{10}$/;

export const isSteamLink = (text) => /steamcommunity\.com/i.test(text);

// What the server's answer about a Steam link is good for: a name to try, or
// the reason there is none.
export const steamLinkTarget = (answer) => {
  const name = String(answer?.data ?? "").trim();
  if (name && !STEAM_ID.test(name)) return { name };
  if (name || answer?.steamId) return { problem: "steamId" };
  const failed = answer?.code ? answer.code !== "not_found" : Boolean(answer?.message);
  return { problem: failed ? "failed" : "notFound" };
};
