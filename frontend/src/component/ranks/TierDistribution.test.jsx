import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import { setTranslations, setDefaultLanguage, t } from "react-switch-lang";
import TierDistribution from "./TierDistribution";
import { RANK_LADDER } from "../../helpers/rankLadder";
import en from "../../Language/en.json";

const tier = (key, share, low, high) => ({
  tier: key,
  count: Math.round(share * 4430),
  share,
  low,
  high,
  n: 4430,
  effectiveN: 865,
  designEffect: 5.1,
  publishable: true,
});

const SAMPLE = {
  seasonId: "division.bro.official.pc-2018-42",
  shard: "steam",
  days: 7,
  accounts: 4430,
  matches: 297,
  // A pooled week, because that is what the copy beside the table promises and
  // what the page now requires before it will draw a reading at all. It stood
  // at 2 while nothing looked at the field.
  windows: 7,
  firstDate: "2026-08-30",
  lastDate: "2026-08-31",
  perMatch: 15,
  tiers: [
    tier("gold", 0.311, 0.2811, 0.3427),
    tier("platinum", 0.2104, 0.1852, 0.238),
    tier("silver", 0.1783, 0.1546, 0.2049),
    tier("crystal", 0.1248, 0.1037, 0.1496),
    tier("bronze", 0.086, 0.0686, 0.1074),
    tier("diamond", 0.0738, 0.0566, 0.0957),
    tier("master", 0.0081, 0.0046, 0.0143),
    tier("unranked", 0.0072, 0.0048, 0.0107),
    { tier: "survivor", count: 1, share: 0.000226, low: 0.00004, high: 0.00128, n: 4430, publishable: false },
  ],
};

// `snapshot={null}` by default: these cases are about what a live read puts on
// the page, and the committed reading would otherwise be what is rendered
// before the request resolves. The snapshot has its own cases at the bottom.
const show = (data, over = {}) =>
  render(
    <TierDistribution
      t={t}
      load={async () => ({ status: 200, data })}
      snapshot={null}
      {...over}
    />,
  );

beforeEach(() => {
  setTranslations({ en });
  setDefaultLanguage("en");
});

afterEach(() => {
  setTranslations({});
});

const rows = (container) => Array.from(container.querySelectorAll(".ranks-page__share"));

// Ladder order, not sorted by size. The hump at Gold and the cliff after
// Diamond are the shape of the thing; sorting by count would flatten it into
// a ranking nobody asked for.
test("lists every ladder tier in ladder order, with unranked last", async () => {
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const keys = rows(container).map((row) => row.getAttribute("data-tier"));
  expect(keys).toEqual([...RANK_LADDER.map((entry) => entry.key), "unranked"]);
});

test("prints each tier's share and how far it could be out", async () => {
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const gold = rows(container).find((row) => row.getAttribute("data-tier") === "gold");
  expect(within(gold).getByText("31.1%")).toBeInTheDocument();
  // (0.3427 - 0.2811) / 2 = 3.08pp
  expect(gold.textContent).toContain("3.1");
});

// n=1 is not a measurement of 0.02%. Printing it would be the one number on
// this page that its own interval disowns.
test("a tier with too few observations says so instead of showing a number", async () => {
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const survivor = rows(container).find((row) => row.getAttribute("data-tier") === "survivor");
  expect(survivor.textContent).toContain(en.pages.ranks.distribution.tooFew);
  expect(survivor.textContent).not.toContain("0.0%");
  expect(survivor.querySelector(".ranks-page__share-fill")).toBeNull();
});

// Five sightings in fourteen thousand are published, and to one decimal they
// used to read "0.0% ±0.0": nobody is a Survivor, and we are certain of it.
test("a published share too small for one decimal does not read as nobody", async () => {
  const { container } = show({
    ...SAMPLE,
    tiers: SAMPLE.tiers.map((row) =>
      row.tier === "survivor" ? { ...tier("survivor", 0.000345, 0.000147, 0.000808), count: 5 } : row),
  });
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const survivor = rows(container).find((row) => row.getAttribute("data-tier") === "survivor");
  expect(survivor.textContent).toContain("<0.1%");
  expect(survivor.textContent).not.toContain("0.0");
  expect(survivor.textContent).not.toContain("±");
});

test("a small share that one decimal can hold keeps its number and its margin", async () => {
  const { container } = show({
    ...SAMPLE,
    tiers: SAMPLE.tiers.map((row) => (row.tier === "survivor" ? tier("survivor", 0.0005, 0.0001, 0.0021) : row)),
  });
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const survivor = rows(container).find((row) => row.getAttribute("data-tier") === "survivor");
  expect(survivor.textContent).toContain("0.1%±0.1");
});

// Off the widest interval, not off the widest share and not off 100%. At
// absolute scale two thirds of the track is permanently empty; scaled off the
// share instead, the top tier's bar fills the whole track and its upper bound
// is clipped away -- so the tier carrying the most uncertainty gets drawn with
// the least.
test("scales the bars so the widest interval still fits on the track", async () => {
  const widest = 0.3427;
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const fill = (key) =>
    rows(container)
      .find((row) => row.getAttribute("data-tier") === key)
      .querySelector(".ranks-page__share-fill").style.width;

  expect(fill("gold")).toBe(`${(0.311 / widest) * 100}%`);
  expect(fill("platinum")).toBe(`${(0.2104 / widest) * 100}%`);
});

test("draws the interval from its low bound to its high one", async () => {
  const widest = 0.3427;
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const range = rows(container)
    .find((row) => row.getAttribute("data-tier") === "platinum")
    .querySelector(".ranks-page__share-range");

  expect(range.style.left).toBe(`${(0.1852 / widest) * 100}%`);
  expect(range.style.width).toBe(`${((0.238 - 0.1852) / widest) * 100}%`);
});

// The defect this replaced, caught by looking at the render: Gold, the tier
// with the widest interval, had its upper bound sliced off by the end of the
// track and so appeared the most certain of them all.
test("no tier's interval runs off the end of its track", async () => {
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const ranges = rows(container)
    .map((row) => row.querySelector(".ranks-page__share-range"))
    .filter(Boolean);

  expect(ranges).toHaveLength(8);
  for (const range of ranges) {
    const right = parseFloat(range.style.left) + parseFloat(range.style.width);
    expect(right).toBeLessThanOrEqual(100);
  }
});

test("states what the sample is measured from", async () => {
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const text = container.textContent;
  expect(text).toContain("4,430");
  expect(text).toContain("297");
  expect(text).toContain("2026-08-30");
  expect(text).toContain("2026-08-31");
});

test("says it is reading before the numbers arrive", () => {
  const { container } = render(
    <TierDistribution t={t} load={() => new Promise(() => {})} snapshot={null} />
  );
  expect(screen.getByText(en.pages.ranks.distribution.loading)).toBeInTheDocument();
  expect(rows(container)).toHaveLength(0);
});

// The article is the point. A census that is down folds this section to one
// line rather than taking the page with it.
test("folds to a single line when the census cannot be reached", async () => {
  const { container } = render(
    <TierDistribution
      t={t}
      load={async () => { throw new Error("offline"); }}
      snapshot={null}
    />
  );
  await screen.findByText(en.pages.ranks.distribution.unavailable);
  expect(rows(container)).toHaveLength(0);
});

// What every season rollover looks like for its first days.
test("says collection has started when no tier is publishable yet", async () => {
  const thin = {
    ...SAMPLE,
    seasonId: "division.bro.official.pc-2018-43",
    accounts: 12,
    matches: 1,
    windows: 1,
    tiers: [{ tier: "gold", count: 12, share: 1, low: 0.7, high: 1, n: 12, publishable: false }],
  };
  const { container } = show(thin);

  await screen.findByText(/just started/i);
  expect(rows(container)).toHaveLength(0);
  // Naming the season is the point of the sentence: the numbers are gone
  // because the season turned over, not because the site broke.
  expect(container.textContent).toContain("43");
});

// What the first run after a reset actually produced: a day of lobbies played
// under season 42, measured against the ladder of season 43, which had opened
// that morning. Nobody had placed, so the unranked bucket held every account
// in the sample and cleared the publication bar on its own -- 2,001 accounts,
// interval ±0.1, and not one rung of the ladder measured.
test("says collection has started when the only publishable row is the unranked bucket", async () => {
  const unplaced = {
    ...SAMPLE,
    seasonId: "division.bro.official.pc-2018-43",
    accounts: 2001,
    matches: 134,
    windows: 1,
    firstDate: "2026-09-08",
    lastDate: "2026-09-08",
    tiers: [
      { tier: "unranked", count: 2001, share: 1, low: 0.998, high: 1, n: 2001,
        effectiveN: 2001, designEffect: 1, publishable: true },
    ],
  };
  const { container } = show(unplaced);

  await screen.findByText(/just started/i);
  expect(rows(container)).toHaveLength(0);
  expect(container.textContent).not.toContain("100.0%");
  expect(container.textContent).toContain("43");
});

test("asks for nothing at all when there is no sample yet", async () => {
  const { container } = show({ ...SAMPLE, accounts: 0, matches: 0, windows: 0, tiers: [] });
  await screen.findByText(/just started/i);
  expect(rows(container)).toHaveLength(0);
});

// --- across a season boundary ---
//
// Ranked resets every three months. For the first days of a new season the API
// keeps serving the finished one, because "almost nobody has placed yet" is a
// true measurement and a misleading answer. The page has to say which season it
// is looking at rather than pass the old one off as current.

test("says so when it is showing a season that has ended", async () => {
  const { container } = show({ ...SAMPLE, current: false });
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const note = container.querySelector(".ranks-page__share-stale");
  expect(note).not.toBeNull();
  expect(note.textContent).toContain("42");
  // The numbers are still shown -- a finished season's distribution is the
  // more meaningful one, it just is not the current one.
  expect(container.textContent).toContain("31.1%");
});

test("does not caveat the season being played right now", async () => {
  const { container } = show({ ...SAMPLE, current: true });
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  expect(container.querySelector(".ranks-page__share-stale")).toBeNull();
});

// A true measurement that reads wrong: on day three of Season 44 the page said
// Platinum was 7% of players, and it settled near 27%.
test("says a young season is still settling, and stops saying it after four weeks", async () => {
  const note = en.pages.ranks.distribution.settling;

  const young = show({ ...SAMPLE, current: true, seasonDay: 5 });
  await waitFor(() => expect(rows(young.container).length).toBeGreaterThan(0));
  expect(young.container.textContent).toContain(note);
  young.unmount();

  const settled = show({ ...SAMPLE, current: true, seasonDay: 40 });
  await waitFor(() => expect(rows(settled.container).length).toBeGreaterThan(0));
  expect(settled.container.textContent).not.toContain(note);
});

test("a reading without the season's age still draws the table", async () => {
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));
  expect(container.textContent).not.toContain(en.pages.ranks.distribution.settling);
  expect(container.textContent).toContain("31.1%");
});

test("the season on show while a new one gathers is not called young", async () => {
  const next = {
    ...SAMPLE,
    seasonId: "division.bro.official.pc-2018-43",
    current: true,
    seasonDay: 1,
    windows: 1,
  };
  const { container } = render(
    <TierDistribution t={t} load={async () => ({ status: 200, data: next })} snapshot={{ ...SAMPLE, seasonDay: 20 }} />
  );
  await screen.findByText(/just started/i);
  expect(container.textContent).not.toContain(en.pages.ranks.distribution.settling);
});

// An older deploy of the API does not send the flag at all. Silence must not
// be read as "this season is over".
test("treats a missing flag as the current season", async () => {
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  expect(container.querySelector(".ranks-page__share-stale")).toBeNull();
});

// --- the committed snapshot ---
//
// The numbers used to reach this section only through the effect above, which
// meant a build-time render -- everything a crawler or an answer engine reads
// -- baked the loading line into the file, and a visitor arriving while the
// free API instance cold-started watched it for twenty seconds.

test("shows the committed reading before any request has finished", () => {
  const { container } = render(
    <TierDistribution t={t} load={() => new Promise(() => {})} snapshot={SAMPLE} />
  );
  expect(rows(container)).toHaveLength(9);
  expect(container.textContent).toContain("31.1%");
  expect(container.textContent).not.toContain(en.pages.ranks.distribution.loading);
});

test("lets the live read overwrite it", async () => {
  const fresher = { ...SAMPLE, tiers: SAMPLE.tiers.map((row) => (row.tier === "gold" ? { ...row, share: 0.288 } : row)) };
  const { container } = render(
    <TierDistribution t={t} load={async () => ({ status: 200, data: fresher })} snapshot={SAMPLE} />
  );
  await waitFor(() => expect(container.textContent).toContain("28.8%"));
  expect(container.textContent).not.toContain("31.1%");
});

// Last week's shares, dated, beat a line saying the sample is unreachable --
// and this is the path a cold Render instance actually takes.
test("keeps the committed reading when the live read fails", async () => {
  const { container } = render(
    <TierDistribution
      t={t}
      load={async () => { throw new Error("offline"); }}
      snapshot={SAMPLE}
    />
  );
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));
  expect(container.textContent).not.toContain(en.pages.ranks.distribution.unavailable);
  expect(container.textContent).toContain("31.1%");
});

// The census controller answers its own failures with HTTP 200 and a message
// where the data should be. Before the snapshot that only cost a loading line;
// now it would replace a full table with the "collection has just started"
// sentence, naming no season at all.
test("does not let a 200 with no payload wipe the table", async () => {
  const { container } = render(
    <TierDistribution t={t} load={async () => ({ status: 200, message: "boom" })} snapshot={SAMPLE} />
  );
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));
  expect(container.textContent).toContain("31.1%");
  expect(container.textContent).not.toMatch(/just started/i);
});

// A new season with no publishable sample keeps the saved graph visible,
// explicitly labelled with its own season rather than passed off as current.
test("shows the historical graph while the new season is gathering", async () => {
  const next = {
    ...SAMPLE,
    seasonId: "division.bro.official.pc-2018-43",
    tiers: [{ tier: "gold", count: 9, share: 1, low: 0.7, high: 1, n: 9, publishable: false }],
  };
  const { container } = render(
    <TierDistribution t={t} load={async () => ({ status: 200, data: next })} snapshot={SAMPLE} />
  );
  await screen.findByText(/just started/i);
  expect(rows(container)).toHaveLength(9);
  expect(container.textContent).toContain("43");
  expect(container.textContent).toContain("31.1%");
  const archive = screen.getByRole("figure");
  expect(archive).not.toBeNull();
  expect(archive).toHaveTextContent("Season 42");
  expect(archive).toHaveTextContent("HISTORICAL SAMPLE");
  expect(archive).toHaveTextContent("2026-08-30 to 2026-08-31");
  expect(within(archive).getByRole("button", { name: "Download chart (PNG)" })).toBeEnabled();
  expect(within(archive).getByRole("button", { name: "Download chart (SVG)" })).toBeEnabled();
});

// The reading that actually shipped on 2026-09-13, and the reason this rule
// exists. One day of season 43 -- the second day of a reset, 145 matches --
// came back with five publishable rungs, so every gate the page had was
// satisfied and the thin day replaced a pooled week of season 42 in the table,
// in the static HTML and in both files the copy invites people to cite. Gold
// read 39.4% against 29.0%, which is not a distribution moving; it is
// re-climbing being measured and published as standing.
test("keeps the finished season while the new one has only a day or two behind it", async () => {
  const secondDayOfAReset = {
    seasonId: "division.bro.official.pc-2018-43",
    current: true,
    shard: "steam",
    days: 7,
    accounts: 2172,
    matches: 145,
    windows: 1,
    firstDate: "2026-09-11",
    lastDate: "2026-09-11",
    perMatch: 15,
    tiers: [
      tier("gold", 0.3936, 0.351, 0.438),
      tier("silver", 0.3343, 0.297, 0.374),
      tier("bronze", 0.1331, 0.105, 0.168),
      tier("platinum", 0.0783, 0.059, 0.103),
      tier("crystal", 0.0078, 0.004, 0.016),
    ],
  };
  const { container } = render(
    <TierDistribution
      t={t}
      load={async () => ({ status: 200, data: secondDayOfAReset })}
      snapshot={SAMPLE}
    />,
  );

  await screen.findByText(/just started/i);
  expect(container.textContent).toContain("31.1%");
  expect(container.textContent).not.toContain("39.4%");

  const archive = screen.getByRole("figure");
  expect(archive).toHaveTextContent("Season 42");
  expect(archive).toHaveTextContent("HISTORICAL SAMPLE");
  // The window under the table has to be the one the numbers were measured
  // over, not the day that failed to replace them.
  expect(archive).toHaveTextContent("2026-08-30 to 2026-08-31");
  expect(container.textContent).not.toContain("2026-09-11");
});

// --- what the numbers are, and are not ---

test("names the platform the sample was drawn from", async () => {
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));
  expect(container.textContent).toContain("PC (Steam)");
});

// The sentence that licenses every interval on the table. 865 is the smallest
// effective sample among the published tiers here, and it is rounded before it
// is printed: a figure that adjusts a count should not read as a count.
test("says what the sample is worth once lobby clustering is allowed for", async () => {
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));
  expect(container.textContent).toContain("870");
  expect(container.textContent).not.toContain("865");
});

test("offers the numbers as files anyone can cite", async () => {
  const { container } = show(SAMPLE);
  await waitFor(() => expect(rows(container).length).toBeGreaterThan(0));

  const links = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
  expect(links).toEqual(["/data/tier-census.json", "/data/tier-census.csv"]);
});
