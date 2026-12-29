const answered = (fields) =>
  Object.fromEntries(Object.entries(fields || {}).filter(([, value]) => value !== null && value !== undefined));

// A fresh rank answer always comes with its extras still to be asked for. Until
// they arrive the same player keeps the ones already on screen.
export const keepProfileExtras = (previous, next) => {
  const accountId = next?.platformInfo?.platformUserId;
  if (!previous?.profile || next?.profile?.status !== "deferred") return next;
  if (!accountId || previous.platformInfo?.platformUserId !== accountId) return next;

  return { ...next, profile: { ...previous.profile, ...answered(next.profile) } };
};

export const mergeProfileExtras = (data, extras) => {
  if (!data || data?.profile?.status !== "deferred") return data;
  if (!extras || typeof extras.status !== "string") return data;

  // A null in a full answer is a fact, the player has no clan. In any other it
  // is a part PUBG did not answer.
  const news = extras.status === "ok" ? extras : answered(extras);
  const profile = { ...data.profile, ...news, banType: extras.banType ?? data.profile.banType };
  if (extras.matchRegions) profile.matchRegions = { ...data.profile.matchRegions, ...extras.matchRegions };

  return { ...data, profile };
};
