const { test } = require("node:test");
const assert = require("node:assert/strict");
const { extractRankedInfo, buildRankBadgeData } = require("./ranked");

// One mode's ranked stats, shaped the way the PUBG API sends them.
const mode = (tier, subTier, currentRankPoint = 0) => ({
  currentTier: subTier === null ? { tier } : { tier, subTier: String(subTier) },
  currentRankPoint,
  bestRankPoint: currentRankPoint,
  roundsPlayed: 10,
});

// Which tier extractRankedInfo picks as the player's headline when two modes
// disagree -- the same comparison that orders the byMode list. Tier names come
// back lower-cased, so the comparison follows.
const higherOf = (a, b) =>
  extractRankedInfo({ "squad-fpp": a, solo: b }).tier.toLowerCase();

// PUBG's ladder, lowest first, as the Season 42 reward table lists it. Crystal
// sits between Platinum and Diamond because the Season 36 dev letter puts it
// there. Grandmaster is deliberately absent: it was a tier in the 2018 ranked
// beta and in nothing since, so pinning it here would assert a rung the game
// does not have.
const LADDER = [
  "Bronze",
  "Silver",
  "Gold",
  "Platinum",
  "Crystal",
  "Diamond",
  "Master",
  "Survivor",
];

test("orders every adjacent pair of tiers the way the ladder does", () => {
  for (let i = 0; i < LADDER.length - 1; i += 1) {
    const lower = LADDER[i];
    const higher = LADDER[i + 1];
    // The best division of the lower tier against the worst of the higher one:
    // the tightest pair, and the one a tier score gets wrong first.
    assert.equal(
      higherOf(mode(lower, 1), mode(higher, 4)),
      higher.toLowerCase(),
      `${higher} IV should outrank ${lower} I`,
    );
  }
});

test("keeps Crystal below Diamond and Master", () => {
  // The regression this file exists for. Crystal scored 55 against Diamond's 50,
  // and the division bonus pushed Crystal I to 64 -- above Master's 60. A
  // Crystal player's card claimed they were the better of the two.
  assert.equal(higherOf(mode("Crystal", 1), mode("Diamond", 4)), "diamond");
  assert.equal(higherOf(mode("Crystal", 1), mode("Master", null)), "master");
  assert.equal(higherOf(mode("Crystal", 4), mode("Platinum", 1)), "crystal");
});

test("ranks divisions within a tier, I highest", () => {
  assert.equal(higherOf(mode("Crystal", 4), mode("Crystal", 1)), "crystal");
  const info = extractRankedInfo({
    "squad-fpp": mode("Crystal", 4),
    solo: mode("Crystal", 1),
  });
  assert.equal(info.subTier, "1");
});

test("breaks a tie on rank points", () => {
  const info = extractRankedInfo({
    "squad-fpp": mode("Diamond", 2, 3100),
    solo: mode("Diamond", 2, 3400),
  });
  assert.equal(info.currentRankPoint, 3400);
});

test("surfaces the average placement ranked reports, per mode and on the headline", () => {
  const info = extractRankedInfo({
    "squad-fpp": { ...mode("Crystal", 1, 2906), avgRank: 7.125 },
    "duo-fpp": { ...mode("Gold", 3, 1800), avgRank: 3.8 },
  });

  // The headline follows the best mode, the same way tier, RP and leaderboard
  // rank do -- not a mean across modes the badge does not name.
  assert.equal(info.avgRank, 7.125);
  assert.deepEqual(
    info.byMode.map((entry) => [entry.mode, entry.avgRank]),
    [["squad-fpp", 7.125], ["duo-fpp", 3.8]],
  );
});

test("leaves the average placement null when ranked does not report one", () => {
  const zeroed = extractRankedInfo({ "squad-fpp": { ...mode("Crystal", 1, 2906), avgRank: 0 } });
  assert.equal(zeroed.avgRank, null);
  assert.equal(zeroed.byMode[0].avgRank, null);
  assert.equal(extractRankedInfo({ solo: mode("Gold", 3) }).avgRank, null);
});

test("gives Crystal its own badge art for every division", () => {
  for (const sub of [1, 2, 3, 4]) {
    assert.equal(
      buildRankBadgeData("Crystal", String(sub)).iconUrl,
      `/images/ranks/opgg/crystal-${sub}.webp`,
    );
  }
});

// Since Season 36 every mode carries the same tier and RP, so which one speaks
// for the player is decided by where the matches were played.
test("between modes of equal rank the one with more rounds is the headline", () => {
  const squad = { ...mode("Crystal", 2, 2894), roundsPlayed: 322, avgRank: 7.9 };
  const duo = { ...mode("Crystal", 2, 2894), roundsPlayed: 8, avgRank: 15.4 };
  const empty = { ...mode("Crystal", 2, 2894), roundsPlayed: 0, avgRank: 0 };

  for (const modes of [
    { "duo-fpp": duo, "squad-fpp": squad },
    { "squad-fpp": squad, "duo-fpp": duo },
    { solo: empty, "duo-fpp": duo, "squad-fpp": squad },
  ]) {
    const info = extractRankedInfo(modes);
    assert.equal(info.mode, "squad-fpp", Object.keys(modes).join(", "));
    assert.equal(info.avgRank, 7.9);
    assert.equal(info.byMode[0].mode, "squad-fpp");
  }
});

test("rounds never outweigh a better rank", () => {
  const info = extractRankedInfo({
    "squad-fpp": { ...mode("Gold", 1, 2400), roundsPlayed: 300 },
    solo: { ...mode("Diamond", 4, 3050), roundsPlayed: 5 },
  });
  assert.equal(info.mode, "solo");
});

test("Master, Survivor and Unranked have no division, whatever PUBG sends beside them", () => {
  for (const [tier, label] of [["Master", "Master"], ["Survivor", "Survivor"], ["Unranked", "Unranked"]]) {
    for (const subTier of ["0", "1", 1, "5", ""]) {
      const info = extractRankedInfo({ squad: { ...mode(tier, null), currentTier: { tier, subTier } } });
      assert.equal(info.subTier, null, `${tier} ${subTier}`);
      assert.equal(info.label, label);
      assert.equal(info.byMode[0].label, label);
      assert.equal(info.byMode[0].subTier, null);
    }
  }
  assert.match(extractRankedInfo({ squad: mode("Survivor", 1) }).iconUrl, /survivor-1\.webp$/);
  assert.equal(extractRankedInfo({ squad: mode("Diamond", 4) }).label, "Diamond 4");
});
