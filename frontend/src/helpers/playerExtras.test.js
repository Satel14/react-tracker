import { keepProfileExtras, mergeProfileExtras } from "./playerExtras";

const DEFERRED_DATA = {
  platformInfo: { platformUserHandle: "Neo" },
  profile: { status: "deferred", error: null, banType: "Innocent", clan: null, survivalMastery: null, weaponMastery: null },
  matches: { summary: { total: 2 }, items: [] },
};

const EXTRAS = {
  status: "ok",
  error: null,
  banType: "Innocent",
  clan: { tag: "NAVI" },
  survivalMastery: { tier: "Gold", level: 3 },
  weaponMastery: [{ raw: "Item_Weapon_FNFal_C", kills: 455 }],
};

test("merges extras over a deferred profile without touching siblings", () => {
  const merged = mergeProfileExtras(DEFERRED_DATA, EXTRAS);
  expect(merged.profile.status).toBe("ok");
  expect(merged.profile.clan.tag).toBe("NAVI");
  expect(merged.profile.weaponMastery).toHaveLength(1);
  expect(merged.matches.summary.total).toBe(2);
  expect(merged.platformInfo.platformUserHandle).toBe("Neo");
});

test("returns the same reference when the profile is not deferred", () => {
  const settled = { ...DEFERRED_DATA, profile: { ...DEFERRED_DATA.profile, status: "ok" } };
  expect(mergeProfileExtras(settled, EXTRAS)).toBe(settled);
});

test("ignores malformed extras payloads", () => {
  expect(mergeProfileExtras(DEFERRED_DATA, null)).toBe(DEFERRED_DATA);
  expect(mergeProfileExtras(DEFERRED_DATA, { data: [] })).toBe(DEFERRED_DATA);
});

test("passes through null data", () => {
  expect(mergeProfileExtras(null, EXTRAS)).toBeNull();
});

test("keeps the known banType when partial extras carry null", () => {
  const partial = { ...EXTRAS, status: "partial", banType: null };
  const merged = mergeProfileExtras(DEFERRED_DATA, partial);
  expect(merged.profile.banType).toBe("Innocent");
  expect(merged.profile.status).toBe("partial");
});

const KNOWN = {
  ...DEFERRED_DATA,
  platformInfo: { platformUserHandle: "Neo", platformUserId: "account.neo" },
  profile: { ...EXTRAS, party: [{ accountId: "account.a", isParty: true }], matchRegions: { m1: "eu" } },
};
const REFRESHED = {
  ...DEFERRED_DATA,
  platformInfo: { platformUserHandle: "Neo", platformUserId: "account.neo" },
  segments: ["new numbers"],
};

test("a refresh of the same player starts from the extras already known", () => {
  const kept = keepProfileExtras(KNOWN, REFRESHED);
  expect(kept.segments).toEqual(["new numbers"]);
  expect(kept.profile).toEqual({ ...KNOWN.profile, status: "deferred" });
  // Still deferred, or the page would never ask for the new ones.
  expect(mergeProfileExtras(kept, EXTRAS).profile.status).toBe("ok");
});

test("a refresh takes the ban status it brings", () => {
  const banned = { ...REFRESHED, profile: { ...REFRESHED.profile, banType: "PermanentBan" } };
  expect(keepProfileExtras(KNOWN, banned).profile.banType).toBe("PermanentBan");
  const unknown = { ...REFRESHED, profile: { ...REFRESHED.profile, banType: null } };
  expect(keepProfileExtras(KNOWN, unknown).profile.banType).toBe("Innocent");
});

test("extras never pass from one account to another", () => {
  const other = { ...REFRESHED, platformInfo: { platformUserHandle: "Trin", platformUserId: "account.trin" } };
  expect(keepProfileExtras(KNOWN, other)).toBe(other);
  expect(keepProfileExtras(null, REFRESHED)).toBe(REFRESHED);
  const nameless = { ...REFRESHED, platformInfo: {} };
  expect(keepProfileExtras({ ...KNOWN, platformInfo: {} }, nameless)).toBe(nameless);
});

test("an answer that carries its own extras is left as it is", () => {
  const settled = { ...REFRESHED, profile: { ...EXTRAS, clan: null } };
  expect(keepProfileExtras(KNOWN, settled)).toBe(settled);
});

test("a part PUBG did not answer keeps what was known, a full answer replaces it", () => {
  const kept = keepProfileExtras(KNOWN, REFRESHED);
  const partial = mergeProfileExtras(kept, {
    status: "partial", error: "clan: Rate Limit Reached", banType: null, clan: null, survivalMastery: null, weaponMastery: null, party: null, matchRegions: { m2: "as" },
  });
  expect(partial.profile).toMatchObject({
    status: "partial",
    clan: { tag: "NAVI" },
    survivalMastery: { level: 3 },
    party: [{ accountId: "account.a", isParty: true }],
    // The region of a finished match does not change.
    matchRegions: { m1: "eu", m2: "as" },
  });
  expect(partial.profile.weaponMastery).toHaveLength(1);

  const left = mergeProfileExtras(kept, { ...EXTRAS, clan: null, weaponMastery: [], party: [] });
  expect(left.profile).toMatchObject({ clan: null, weaponMastery: [], party: [] });
});

test("a failed call only says so", () => {
  const kept = keepProfileExtras(KNOWN, REFRESHED);
  const failed = mergeProfileExtras(kept, { status: "error" });
  expect(failed.profile).toEqual({ ...kept.profile, status: "error" });
});
