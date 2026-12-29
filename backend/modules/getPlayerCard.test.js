const { test } = require("node:test");
const assert = require("node:assert/strict");

// Mock ./getPlayerRank BEFORE requiring the module under test so the real PUBG
// pipeline (env vars + network) never loads. getPlayerCard destructures
// parsePlayerRank at require time, so delegate through a mutable rankImpl.
let rankImpl;
const grPath = require.resolve("./getPlayerRank");
require.cache[grPath] = {
  id: grPath,
  filename: grPath,
  loaded: true,
  exports: { parsePlayerRank: (...args) => rankImpl(...args) },
};

// Stub the native SVG->PNG renderer: deterministic output + capture the SVG
// that buildCardPng feeds it, so we can prove the real player object reached buildSvg.
let lastSvg = null;
const resvgPath = require.resolve("@resvg/resvg-js");
require.cache[resvgPath] = {
  id: resvgPath,
  filename: resvgPath,
  loaded: true,
  exports: {
    Resvg: class {
      constructor(svg) { lastSvg = svg; }
      render() { return { asPng: () => Buffer.from("PNGDATA") }; }
    },
  },
};

// What an earlier lookup left in memory, as the module under test will see it.
let inMemory = null;
require("./playerRank/state").getStalePlayerData = () => inMemory;

const { buildCardPng, getPlayerCard } = require("./getPlayerCard");

// The real shape parsePlayerRank resolves to: an { data } envelope.
const rankResult = {
  data: {
    platformInfo: { platformUserHandle: "Ninja", platformSlug: "steam" },
    segments: [{
      stats: {
        kd: { displayValue: "3.14" },
        wlPercentage: { displayValue: "12%" },
        avgDamage: { displayValue: "250" },
        matchesPlayed: { displayValue: "99" },
      },
    }],
    season: { rankedInfo: { label: "Diamond", tier: "diamond", currentRankPoint: 4200 } },
  },
};

test("buildCardPng unwraps parsePlayerRank's { data } envelope and renders a PNG", async () => {
  rankImpl = async () => rankResult;
  const png = await buildCardPng({ platform: "steam", gameId: "Ninja" });
  assert.ok(Buffer.isBuffer(png));
  assert.equal(png.toString(), "PNGDATA");
  // Proves the inner player (with platformInfo) — not the envelope — reached buildSvg.
  assert.match(lastSvg, /Ninja/);
  assert.match(lastSvg, /Diamond/);
});

// Advance widths of DejaVu Sans Bold, Debian's default font and one of the
// widest. Which font draws the card is up to the host.
const EM = { ",": 0.38, ".": 0.38, "%": 1.002, "\u00a0": 0.348 };
const widthEm = (text) => [...text].reduce((sum, char) => sum + (EM[char] ?? 0.696), 0);

test("the four numbers stay in their columns, up to the longest ones", async () => {
  const players = [
    ["2.62", "7.5%", "311", "723"],
    ["1.10", "12.4%", "311", "2,723"],
    ["12.34", "100%", "1,234", "14,838"],
    ["123.45", "15.25%", "12\u00a0345", "114\u00a0838"],
  ];
  for (const [kd, wlPercentage, avgDamage, matchesPlayed] of players) {
    const stats = Object.fromEntries(
      Object.entries({ kd, wlPercentage, avgDamage, matchesPlayed }).map(([key, displayValue]) => [key, { displayValue }]),
    );
    rankImpl = async () => ({ data: { ...rankResult.data, segments: [{ stats }] } });
    await buildCardPng({ platform: "steam", gameId: "Ninja" });

    const starts = [...lastSvg.matchAll(/translate\((\d+), 240\)/g)].map((match) => Number(match[1]));
    const numbers = [...lastSvg.matchAll(/y="80"[^>]*font-size="([\d.]+)"[^>]*>([^<]+)</g)];
    assert.deepEqual(numbers.map((match) => match[2]), [kd, wlPercentage, avgDamage, matchesPlayed]);
    numbers.forEach(([, size, text], column) => {
      const end = starts[column] + Number(size) * widthEm(text);
      assert.ok(end <= (starts[column + 1] ?? 1160) - 8, `${text} ends at ${Math.round(end)}`);
      assert.ok(Number(size) >= 40, `${text} is drawn at ${size}px`);
    });
  }
});

// PUBG has no all-seasons numbers for ranked matches, and a rank stands above.
test("the card says which matches its numbers count", async () => {
  rankImpl = async () => rankResult;
  await buildCardPng({ platform: "steam", gameId: "Ninja" });
  assert.match(lastSvg, /Normal matches, all seasons/);
});

test("a rank PUBG did not send is left out, not called unranked", async () => {
  const lineUnderTheName = async (unanswered) => {
    rankImpl = async () => ({ data: { ...rankResult.data, season: { rankedInfo: null }, unanswered } });
    await buildCardPng({ platform: "steam", gameId: "Ninja" });
    return /letter-spacing="3">\s*(STEAM[^<]*?)\s*</.exec(lastSvg)[1];
  };
  assert.equal(await lineUnderTheName(["ranked"]), "STEAM");
  assert.equal(await lineUnderTheName(["season", "matches"]), "STEAM - Unranked");
  assert.equal(await lineUnderTheName(undefined), "STEAM - Unranked");
});

test("a card without the rank gets it two minutes later", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-29T12:00:00Z") });
  const card = () => getPlayerCard({ platform: "steam", gameId: "Waiting" });
  rankImpl = async () => ({ data: { ...rankResult.data, season: { rankedInfo: null }, unanswered: ["ranked"] } });
  await card();
  assert.doesNotMatch(lastSvg, / RP/);

  rankImpl = async () => rankResult;
  t.mock.timers.tick(2 * 60 * 1000);
  await card();
  assert.match(lastSvg, /Diamond - 4,200 RP/);
});

test("buildCardPng throws 'Player not found' when parsePlayerRank yields nothing", async () => {
  rankImpl = async () => null;
  await assert.rejects(
    buildCardPng({ platform: "steam", gameId: "Nobody" }),
    /Player not found/
  );
});

test("buildCardPng throws 'Player not found' when the envelope lacks platformInfo", async () => {
  rankImpl = async () => ({ data: { segments: [], season: {} } });
  await assert.rejects(
    buildCardPng({ platform: "steam", gameId: "Ghost" }),
    /Player not found/
  );
});

test("a card that could not be drawn from memory does not block the next request", async () => {
  inMemory = { data: {} };
  await assert.rejects(getPlayerCard({ platform: "steam", gameId: "Broken", onlyKnown: true }), /not found/);

  rankImpl = async () => rankResult;
  assert.ok(await getPlayerCard({ platform: "steam", gameId: "Broken" }));
});

test("a card drawn from an older copy is for other sites, not for our own visitors", async () => {
  const at = (currentRankPoint) => ({
    data: { ...rankResult.data, season: { rankedInfo: { label: "Gold 2", tier: "gold", currentRankPoint } } },
  });
  inMemory = at(2300);
  rankImpl = async () => at(2650);
  const card = (onlyKnown) => getPlayerCard({ platform: "steam", gameId: "Climber", onlyKnown });
  const lastDrawn = () => /[\d,]+ RP/.exec(lastSvg)[0];

  const older = await card(true);
  assert.equal(lastDrawn(), "2,300 RP");
  assert.equal(await card(true), older, "drawn once for all the pages that show it");

  const own = await card(false);
  assert.equal(lastDrawn(), "2,650 RP");
  assert.equal(await card(false), own);
  assert.equal(await card(true), own, "from then on other sites show the newer one too");
});

// Every tier the ranked pipeline can produce, in ladder order. Kept here rather
// than imported so the card's palette is pinned against the ladder itself, not
// against whatever the card already happens to know.
const PLAYABLE_TIERS = [
  "bronze",
  "silver",
  "gold",
  "platinum",
  "crystal",
  "diamond",
  "master",
  "grandmaster",
  "survivor",
];

const cardFor = async (tier) => {
  rankImpl = async () => ({
    data: {
      ...rankResult.data,
      season: { rankedInfo: { label: tier, tier, currentRankPoint: 2500 } },
    },
  });
  await buildCardPng({ platform: "steam", gameId: "Ninja" });
  return lastSvg;
};

// The fallback in getPlayerCard.js. A real tier reaching it means the card is
// painting the accent green and claiming it is that tier's colour -- which is
// what every Crystal player's share card did, because the palette was written
// before Crystal existed and nothing failed when it was added to the ladder.
const FALLBACK = "#78f7a8";

test("paints every ranked tier in its own colour, never the fallback", async () => {
  for (const tier of PLAYABLE_TIERS) {
    const svg = await cardFor(tier);
    assert.ok(
      !svg.includes(FALLBACK),
      `${tier} fell back to ${FALLBACK} instead of having a colour of its own`,
    );
  }
});

test("still falls back for a tier that is not a tier", async () => {
  assert.ok((await cardFor("")).includes(FALLBACK));
  assert.ok((await cardFor("nonsense")).includes(FALLBACK));
});
