import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { setTranslations, setDefaultLanguage, setLanguage, t } from "react-switch-lang";
import RankPercentile from "./RankPercentile";
import en from "../../Language/en.json";
import ua from "../../Language/ua.json";

const SEASON = "division.bro.official.pc-2018-42";

// 101 thresholds, highest first, exactly as the endpoint ships them.
const thresholds = Array.from({ length: 101 }, (_, i) => Math.round(3600 - (2600 * i) / 100));

const payload = (over = {}) => ({
  seasonId: SEASON,
  shard: "steam",
  accounts: 4430,
  rpPercentiles: thresholds,
  ...over,
});

const show = (props = {}, data = payload()) =>
  render(
    <MemoryRouter>
      <RankPercentile
        t={t}
        seasonId={SEASON}
        platform="steam"
        rankPoint={thresholds[16]}
        load={async () => ({ status: 200, data })}
        {...props}
      />
    </MemoryRouter>
  );

beforeEach(() => {
  setTranslations({ en });
  setDefaultLanguage("en");
});

afterEach(() => {
  setTranslations({});
});

const line = () => document.querySelector(".player-rank-percentile");
const badge = () => document.querySelector(".player-rank-percentile__top");

// The sentence without the badge, which is what has to stay short and plain.
const sentence = () => {
  const copy = line().cloneNode(true);
  copy.querySelector(".player-rank-percentile__top")?.remove();
  return copy.textContent.replace(/\s+/g, " ").trim();
};

// Counted out of a hundred rather than as a percentile. "Top 6%" makes the
// reader invert it themselves to see that it is good -- and most do not.
test("tells the player how many out of a hundred they are above", async () => {
  show();
  const note = await screen.findByRole("link", { name: /Better than/ });

  // The line says "better than n out of 100 players", and /rank-points is the
  // page that answers that sentence. /ranks#distribution answers the
  // neighbouring question about tier shares.
  expect(note).toHaveAttribute("href", "/rank-points");
  // 16th percentile from the top means 84 of every 100 are below. The plain
  // sentence carries that; the percentile sits beside it as a badge, for
  // readers who already think in "top n%".
  expect(sentence()).toMatch(/\b84\b/);
  expect(sentence()).not.toMatch(/\b16\b/);
  expect(badge().textContent).toMatch(/16\s*%/);
});

// The two numbers are the same measurement from opposite ends, so they must
// always add up. A badge drifting from the sentence beside it would be worse
// than having no badge.
test("the badge and the sentence never disagree", async () => {
  for (const at of [1, 16, 50]) {
    document.body.innerHTML = "";
    show({ rankPoint: thresholds[at] });
    await screen.findByRole("link", { name: /Better than/ });

    const above = Number(sentence().match(/\d+/)[0]);
    const percentile = Number(badge().textContent.match(/\d+/)[0]);
    expect(above + percentile, `percentile ${at}`).toBe(100);
  }
});

// One direction at every level. The number rises with skill, so it never has
// to be read backwards and there is no threshold where the sentence flips.
test("counts the same way at the top and at the bottom", async () => {
  const readings = [
    [thresholds[1], 99],
    [thresholds[16], 84],
    [thresholds[50], 50],
    [thresholds[78], 22],
    [thresholds[97], 3],
  ];

  for (const [rankPoint, expected] of readings) {
    document.body.innerHTML = "";
    show({ rankPoint });
    await screen.findByRole("link", { name: /Better than/ });
    expect(line().textContent, `${rankPoint} RP`).toMatch(new RegExp(`\\b${expected}\\b`));
  }
});

test("says nothing until the sample has arrived", () => {
  show({ load: () => new Promise(() => {}) });
  expect(line()).toBeNull();
});

// The player page is noindex, follow -- this footnote is how it passes
// equity to /ranked-lobbies, which answers the neighbouring question about
// who actually shares a lobby with this tier.
test("links to the ranked lobby mix beside the standing", async () => {
  show();
  await screen.findByRole("link", { name: /Better than/ });

  const lobbyLink = screen.getByRole("link", { name: en.pages.player.percentile.lobbyLink });
  expect(lobbyLink).toHaveAttribute("href", "/ranked-lobbies");
});

// The page can be showing any season. A standing has to be measured against
// the ladder it belongs to, and after a reset the census serves the previous
// season for days.
test("says nothing when the census is about a different season", async () => {
  show({ seasonId: "division.bro.official.pc-2018-43" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(line()).toBeNull();
});

// The census samples Steam lobbies only. Kakao runs its own ladder under the
// same PC season id, so the season check alone let a Kakao player be ranked
// against Steam players -- "better than 99 out of 100" on a ladder /ranks says
// it does not measure. Found live on 2026-10-27.
test("says nothing for a profile on a shard the census did not sample", async () => {
  for (const platform of ["kakao", "psn", "xbox", undefined]) {
    document.body.innerHTML = "";
    show({ platform });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(line()).toBeNull();
  }
});

test("says nothing when the census does not name the shard it sampled", async () => {
  show({}, payload({ shard: undefined }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(line()).toBeNull();
});

test("says nothing when the sample was too thin to cut", async () => {
  show({}, payload({ rpPercentiles: null }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(line()).toBeNull();
});

test("says nothing for a player with no ranked reading", async () => {
  for (const rankPoint of [null, undefined, 0 / 0, ""]) {
    document.body.innerHTML = "";
    show({ rankPoint });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(line(), String(rankPoint)).toBeNull();
  }
});

test("says nothing when the census cannot be reached", async () => {
  show({ load: async () => { throw new Error("offline"); } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(line()).toBeNull();
});

// The visible line answers the one question the reader came with. How the
// number was arrived at is real and has to be reachable, but in the same
// sentence it buried the answer -- so it moves to the hover and to the page
// the link already points at.
test("keeps the methodology out of the visible line", async () => {
  show();
  const link = await screen.findByRole("link", { name: /Better than/ });

  expect(line().textContent).not.toContain("4,430");
  expect(line().textContent).not.toMatch(/7 days|sampled/i);
  expect(link.getAttribute("title")).toContain("4,430");
  expect(link.getAttribute("title")).toContain("7");
});

test("keeps the plain sentence short", async () => {
  show();
  await screen.findByRole("link", { name: /Better than/ });
  expect(sentence().length).toBeLessThan(45);
});

// "Top 97%" is not a phrase anybody uses -- the idiom only works for small
// numbers. Past halfway the badge stops meaning anything and would land
// hardest on the players it reads worst for, so it goes away and the plain
// sentence stands alone.
test("drops the badge once top-n%% stops being a phrase", async () => {
  for (const [at, expected] of [[50, true], [51, false], [78, false], [97, false]]) {
    document.body.innerHTML = "";
    show({ rankPoint: thresholds[at] });
    await screen.findByRole("link", { name: /Better than/ });

    expect(Boolean(badge()), `percentile ${at}`).toBe(expected);
    // The sentence itself never goes away, at any level.
    expect(sentence(), `percentile ${at}`).toMatch(/\d+/);
  }
});

test("sends a Ukrainian reader to the Ukrainian pages", async () => {
  setTranslations({ en, ua });
  setLanguage("ua");
  show();
  const links = await screen.findAllByRole("link");
  expect(links.map((link) => link.getAttribute("href"))).toEqual(["/ua/rank-points", "/ua/ranked-lobbies"]);
});
