import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ROUTE_META } from "./routeMeta";
import { reportedLink, reportedPage, reportedReferrer } from "./reportedPage";

const origin = "https://www.pubgtracker.top";
const NAME = "WhiteChaseSmoker";
const ACCOUNT = `account.${"a1".repeat(16)}`;
const MATCH = "130fc7e5-4d9d-4551-a427-d0d99ca8f9dc";

const told = (address) => {
  const { pathname, search } = new URL(address, origin);
  return reportedPage({ origin, pathname, search });
};

describe("what Google is told instead of the address", () => {
  it.each([
    [`/player/steam/${NAME}`, "/player/steam/:name"],
    [`/player/steam/${ACCOUNT}`, "/player/steam/:name"],
    ["/player/xbox/Some%20Gamer", "/player/xbox/:name"],
    [`/player/kakao/${NAME}?tab=matches`, "/player/kakao/:name?tab=matches"],
    [`/match/psn/${MATCH}/replay`, "/match/psn/:id/replay"],
    [`/match/steam/${MATCH}/replay?accountId=${ACCOUNT}&playerName=${NAME}&tab=kills`, "/match/steam/:id/replay?tab=kills"],
    [`/compare?p1=steam:${NAME}&p2=xbox:Other`, "/compare"],
    ["/leaderboards?platform=pc-eu&mode=squad", "/leaderboards?platform=pc-eu&mode=squad"],
  ])("%s is %s", (address, page) => {
    expect(told(address).page_location).toBe(`${origin}${page}`);
  });

  it.each(ROUTE_META.map(({ path, title }) => [path, title]))("%s keeps its address and its title", (path, title) => {
    expect(told(path)).toEqual({ page_location: `${origin}${path}`, page_title: title });
  });

  // This is how a visit from ChatGPT is told from a direct one.
  it("keeps the words that say where a visitor came from", () => {
    expect(told("/ranks?utm_source=chatgpt.com&utm_medium=x&q=1").page_location).toBe(`${origin}/ranks?utm_source=chatgpt.com&utm_medium=x`);
  });

  // A mistyped address may hold a name as well, in any place.
  it.each([
    `/plyer/steam/${NAME}`, `/player/${NAME}`, `/player/${NAME}/steam`, `/player/steam/${NAME}/more`,
    `/match/steam/${NAME}`, `/match/${NAME}/1/replay`, `/${NAME}`, `/${NAME}?tab=matches`,
  ])("%s is only an address that does not exist", (address) => {
    expect(told(address).page_location.split("?")[0]).toBe(`${origin}/404`);
    expect(told(address).page_title).toMatch(/not found/i);
  });

  // A new page with somebody's name in its address needs a kind of its own.
  it("knows every page the router has, except the overlay, which is not counted", () => {
    const router = readFileSync(fileURLToPath(new URL("../router/routes.js", import.meta.url)), "utf8");
    const paths = [...router.matchAll(/\bpath:\s*"([^"]+)"/g)].map(([, path]) => path);
    expect(paths.length).toBeGreaterThan(15);
    const unknown = paths
      .filter((path) => path !== "/404" && !path.startsWith("/overlay/"))
      .filter((path) => told(path.replace(":platform", "steam").replace(/:\w+/g, "x")).page_location === `${origin}/404`);
    expect(unknown, "add it to KINDS in reportedPage.js").toEqual([]);
  });

  it("gives no name away in a title either", () => {
    for (const address of [`/player/steam/${NAME}`, `/match/steam/${MATCH}/replay?playerName=${NAME}`, `/${NAME}`]) {
      expect(JSON.stringify(told(address)), address).not.toMatch(new RegExp(`${NAME}|${MATCH}`, "i"));
    }
    expect(told(`/player/steam/${NAME}`).page_title).toBe(":name - PUBG stats, ranked RP and match history");
  });
});

describe("the page a visitor came from", () => {
  it("is cleaned when it is one of ours", () => {
    expect(reportedReferrer(`${origin}/player/steam/${NAME}?tab=squad`, origin)).toBe(`${origin}/player/steam/:name?tab=squad`);
    expect(reportedReferrer(`${origin}/`, origin)).toBe(`${origin}/`);
  });

  it("is only the site when it is somebody else's", () => {
    expect(reportedReferrer("https://www.google.com/", origin)).toBe("https://www.google.com/");
    expect(reportedReferrer(`https://example.com/user/${NAME}?q=${NAME}#${NAME}`, origin)).toBe("https://example.com/");
    expect(reportedReferrer(`https://example.com?q=${NAME}`, origin)).toBe("https://example.com/");
    expect(reportedReferrer("android-app://com.google.android.gm/", origin)).toBe("android-app://com.google.android.gm/");
    expect(reportedReferrer("https://www.pubgtracker.top.example.com/x", origin)).toBe("https://www.pubgtracker.top.example.com/");
  });

  it("is nothing when there is none", () => {
    expect(reportedReferrer("", origin)).toBe("");
  });
});

it("a link that was followed is only a site, or a file of ours", () => {
  expect(reportedLink(`https://pubg.report/matches/${MATCH}/77`, origin)).toBe("https://pubg.report/");
  expect(reportedLink(`${origin}/player/steam/${NAME}`, origin)).toBe(`${origin}/`);
  expect(reportedLink(`${origin}/data/tier-census.csv`, origin)).toBe(`${origin}/data/tier-census.csv`);
  expect(reportedLink("mailto:somebody@example.com", origin)).toBe("mailto:somebody@example.com");
});
