const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { createSeasonCatalogService } = require("./seasonCatalog");
const { CURRENT_SEASON_CACHE_DURATION } = require("./state");

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const seasonId = (number) => `division.bro.official.pc-2018-${number}`;
const listOf = (current) => ({
  data: [current - 1, current].map((number) => ({
    type: "season",
    id: seasonId(number),
    attributes: { isCurrentSeason: number === current, isOffseason: false },
  })),
});

const realNow = Date.now;
const realLog = console.log;
let now;
let answer;
let asked;

beforeEach(() => {
  now = Date.UTC(2026, 11, 29);
  Date.now = () => now;
  console.log = () => {};
  asked = 0;
  answer = async () => listOf(44);
});
afterEach(() => {
  Date.now = realNow;
  console.log = realLog;
});

const service = () => createSeasonCatalogService({
  seasonCatalogCache: new Map(),
  currentSeasonCacheDuration: CURRENT_SEASON_CACHE_DURATION,
  doRequest: async () => {
    asked += 1;
    return answer();
  },
});
const settle = () => new Promise((resolve) => setImmediate(resolve));
const silence = () => new Promise(() => {});

test("the list is asked for once an hour", async () => {
  const { getSeasonCatalog } = service();
  assert.equal(CURRENT_SEASON_CACHE_DURATION, HOUR);

  await getSeasonCatalog("steam");
  now += HOUR - 1000;
  await getSeasonCatalog("steam");
  assert.equal(asked, 1);
});

test("an expired list is handed out at once and replaced behind the scenes", async () => {
  const { getSeasonCatalog } = service();
  await getSeasonCatalog("steam");

  now += HOUR + MIN;
  let release;
  answer = () => new Promise((resolve) => { release = () => resolve(listOf(45)); });
  const during = await Promise.all([getSeasonCatalog("steam"), getSeasonCatalog("steam")]);
  during.forEach((catalog) => assert.equal(catalog.currentSeasonId, seasonId(44)));
  assert.equal(asked, 2, "one refresh, however many are waiting for it");

  release();
  await settle();
  assert.equal((await getSeasonCatalog("steam")).currentSeasonId, seasonId(45));
  assert.equal(asked, 2);
});

// The first visitor after a quiet spell on a small platform would otherwise get
// a season that ended days ago, marked as the current one.
test("a list that is hours old is not handed out while a new one can be had", async () => {
  const { getSeasonCatalog } = service();
  await getSeasonCatalog("psn");

  now += 4 * 24 * HOUR;
  answer = async () => listOf(45);
  assert.equal((await getSeasonCatalog("psn")).currentSeasonId, seasonId(45));
});

test("a failed refresh keeps the old list, whatever its age, and waits a minute before the next try", async () => {
  const { getSeasonCatalog } = service();
  await getSeasonCatalog("steam");

  now += 4 * 24 * HOUR;
  answer = async () => { throw new Error("PUBG did not answer"); };
  assert.equal((await getSeasonCatalog("steam")).currentSeasonId, seasonId(44));
  assert.equal(asked, 2);

  // Nobody else has to wait for the same silence.
  answer = silence;
  now += 30 * 1000;
  assert.equal((await getSeasonCatalog("steam")).currentSeasonId, seasonId(44));
  assert.equal(asked, 2);

  now += 31 * 1000;
  answer = async () => listOf(45);
  assert.equal((await getSeasonCatalog("steam")).currentSeasonId, seasonId(45));
});

test("a list without seasons is no answer: it never replaces a good one and is not kept", async () => {
  const { getSeasonCatalog } = service();
  answer = async () => ({ data: [] });
  await assert.rejects(getSeasonCatalog("steam"), /empty season list/);

  answer = async () => listOf(44);
  assert.equal((await getSeasonCatalog("steam")).currentSeasonId, seasonId(44), "asked again right away");

  now += 4 * 24 * HOUR;
  answer = async () => ({});
  assert.equal((await getSeasonCatalog("steam")).currentSeasonId, seasonId(44));
});

test("without any list the failure is passed on, for every caller", async () => {
  const { getSeasonCatalog } = service();
  const failure = Object.assign(new Error("Rate Limit Reached"), { status: 429 });
  answer = async () => { throw failure; };
  const [first, second] = await Promise.allSettled([getSeasonCatalog("steam"), getSeasonCatalog("steam")]);
  assert.equal(first.reason, failure);
  assert.equal(second.reason, failure);
  assert.equal(asked, 1);
});

// PUBG keeps no player data for it, so choosing it leads to an empty page.
test("a season without a number is not offered", async () => {
  const { getSeasonCatalog } = service();
  answer = async () => ({
    data: [...listOf(44).data, { type: "season", id: "division.bro.official.2017-beta", attributes: { isCurrentSeason: false, isOffseason: false } }],
  });
  const { seasons } = await getSeasonCatalog("steam");
  assert.deepEqual(seasons.map((season) => season.seasonNumber), [44, 43]);
});
