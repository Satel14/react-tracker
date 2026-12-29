import { PRODUCTION_API_URL } from "../api/apiBase";
import { contentPolicy } from "./contentPolicy";

const ORIGIN = "https://www.pubgtracker.top";
const OFF_SWITCH = "ga-disable-G-45MK19MZZS";
const { fetch } = window;

let startCounting, stopCounting, showPage, trackEvent;

beforeEach(async () => {
  vi.resetModules();
  // eslint-disable-next-line no-undef
  jsdom.reconfigure({ url: `${ORIGIN}/player/steam/NickAlpha` });
  ({ startCounting, stopCounting, showPage, trackEvent } = await import("./analytics"));
});

afterEach(() => {
  vi.restoreAllMocks();
  library()?.remove();
  added().forEach((policy) => policy.remove());
  window.fetch = fetch;
  delete navigator.sendBeacon;
  for (const name of ["gtag", "dataLayer", OFF_SWITCH]) delete window[name];
  for (const cookie of document.cookie.split("; ")) {
    const [name] = cookie.split("=");
    document.cookie = `${name}=; path=/; max-age=0`;
    document.cookie = `${name}=; path=/; max-age=0; domain=pubgtracker.top`;
  }
});

const library = () => document.querySelector('script[src*="googletagmanager.com"]');
const added = () => [...document.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')];
// What the served policy allows, without Google's counter.
const allBut = (directive) => {
  const served = contentPolicy({ pages: ["<script>a()</script>"], apiUrl: PRODUCTION_API_URL });
  return sources(served, directive).filter((source) => !/google|'sha256/.test(source));
};
const sources = (policy, directive) => new RegExp(`${directive} ([^;]+)`).exec(policy)[1].split(" ");
const visit = (address) => {
  const { pathname, search } = new URL(address, ORIGIN);
  showPage({ pathname, search });
};

// What Google makes of the queue: "set" holds for every event after it.
const reported = () => {
  let page = {};
  return (window.dataLayer ?? []).flatMap((message) => {
    const [command, first, second] = message.length ? message : [];
    if (command === "set") page = { ...page, ...first };
    return command === "event" ? [{ name: first, ...page, ...second }] : [];
  });
};
const views = () => reported().filter(({ name }) => name === "page_view").map((view) => view.page_location.replace(ORIGIN, ""));

test("nothing of Google's is here until counting starts", () => {
  visit("/player/steam/NickAlpha");
  trackEvent("player_lookup", { result: "found" });
  expect(library()).toBeNull();
  expect(window.dataLayer).toBeUndefined();
});

test("the page on screen is counted once, and by its kind", () => {
  visit("/player/steam/NickAlpha?tab=matches");
  startCounting();
  startCounting();
  expect(views()).toEqual(["/player/steam/:name?tab=matches"]);
  expect(reported()[0].page_title).toBe(":name - PUBG stats, ranked RP and match history");
  // Its own count of the first page would carry the real address.
  expect([...window.dataLayer.find(([command]) => command === "config")]).toEqual(["config", "G-45MK19MZZS", { send_page_view: false }]);
  expect(document.querySelectorAll('script[src*="googletagmanager.com"]')).toHaveLength(1);
  expect(library().src).toBe("https://www.googletagmanager.com/gtag/js?id=G-45MK19MZZS");
});

// For some words behind the question mark, ?q= is one, the library reports a
// search while it is being set up, before it hears of any view.
test("the clean address is there before the library is set up", () => {
  // eslint-disable-next-line no-undef
  jsdom.reconfigure({ url: `${ORIGIN}/player/steam/NickAlpha?q=1&tab=squad` });
  vi.spyOn(document, "referrer", "get").mockReturnValue(`${ORIGIN}/player/steam/NickBeta`);
  startCounting();
  const commands = window.dataLayer.map((message) => [...message]);
  const setUp = commands.findIndex(([command]) => command === "config");
  expect(commands.slice(0, setUp).filter(([command]) => command === "set")).toEqual([["set", {
    page_location: `${ORIGIN}/player/steam/:name?tab=squad`,
    page_title: ":name - PUBG stats, ranked RP and match history",
    page_referrer: `${ORIGIN}/player/steam/:name`,
  }]]);
});

// 165 KB that would compete with the page for a phone's connection.
test("the library waits until the page has loaded", () => {
  const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
  visit("/");
  startCounting();
  expect(library()).toBeNull();
  expect(views()).toEqual(["/"]);
  readyState.mockReturnValue("complete");
  window.dispatchEvent(new Event("load"));
  expect(library()).not.toBeNull();
});

test("a move inside the app is one view, and says which page it came from", () => {
  startCounting();
  visit("/player/steam/NickAlpha");
  visit("/player/steam/NickBeta");
  visit("/player/steam/NickBeta?tab=squad");
  visit("/match/steam/abc/replay?accountId=account.1&playerName=NickBeta");
  expect(views()).toEqual(["/player/steam/:name", "/player/steam/:name", "/player/steam/:name?tab=squad", "/match/steam/:id/replay"]);
  expect(reported().at(-1)).toMatchObject({
    page_title: "PUBG match replay - map, drops and the final circle",
    page_referrer: `${ORIGIN}/player/steam/:name?tab=squad`,
  });
  expect(JSON.stringify(window.dataLayer)).not.toMatch(/Nick|abc|account\./);
});

test("the same page again is not another view", () => {
  startCounting();
  visit("/compare?p1=steam:NickAlpha&p2=steam:NickBeta");
  visit("/compare?p1=steam:NickBeta&p2=steam:NickAlpha");
  visit("/compare?p1=steam:NickBeta&p2=steam:NickAlpha");
  expect(views()).toEqual(["/compare"]);
});

test("the first view says which site the visitor came from, and later events which page they are on", () => {
  vi.spyOn(document, "referrer", "get").mockReturnValue("https://www.google.com/search?q=NickAlpha");
  visit("/ranks");
  visit("/player/steam/NickAlpha");
  // Allowed only now: the visit still came from Google.
  startCounting();
  trackEvent("player_lookup", { result: "found" });
  expect(reported()).toMatchObject([
    { name: "page_view", page_referrer: "https://www.google.com/" },
    { name: "player_lookup", result: "found", page_location: `${ORIGIN}/player/steam/:name` },
  ]);
});

describe("what the library tells itself about the page", () => {
  // It takes over dataLayer.push when it arrives and hears everything after that.
  const listen = () => {
    const heard = [];
    const { dataLayer } = window;
    const push = dataLayer.push;
    dataLayer.push = (...messages) => { heard.push(...messages); return push.apply(dataLayer, messages); };
    library().dispatchEvent(new Event("load"));
    return () => heard.filter(({ event }) => event);
  };

  // With "Page changes based on browser history events" on in GA4, it counts
  // moves by itself and takes the address from the address bar.
  test("news of a move never reaches it", () => {
    visit("/");
    startCounting();
    const heard = listen();
    window.dataLayer.push({ event: "gtm.historyChange-v2", "gtm.newUrl": `${ORIGIN}/player/steam/NickAlpha` });
    window.dataLayer.push({ event: "gtm.historyChange", "gtm.newUrl": `${ORIGIN}/player/steam/NickAlpha` });
    window.dataLayer.push({ event: "gtm.scrollDepth" });
    visit("/player/steam/NickAlpha");
    expect(heard()).toEqual([{ event: "gtm.scrollDepth" }]);
    expect(views()).toEqual(["/", "/player/steam/:name"]);
  });

  // A link to a clip names the match and the kill in it.
  test("of a link out it hears only which site it leads to", () => {
    startCounting();
    const heard = listen();
    for (const url of ["https://pubg.report/matches/130fc7e5/77", "https://www.twitch.tv/videos/1?t=2h", "https://send.monobank.ua/jar/6CkbEbsxW4", `${ORIGIN}/data/tier-census.csv`]) {
      window.dataLayer.push({ event: "gtm.linkClick", "gtm.elementUrl": url });
    }
    expect(heard().map((message) => message["gtm.elementUrl"])).toEqual([
      "https://pubg.report/", "https://www.twitch.tv/", "https://send.monobank.ua/", `${ORIGIN}/data/tier-census.csv`,
    ]);
  });
});

// Refused elsewhere, its report on itself goes out as another request for the
// library, with the real address behind the question mark.
test("once the library is here, nothing more is loaded from Google", () => {
  visit("/");
  startCounting();
  expect(added()).toHaveLength(0);
  library().dispatchEvent(new Event("load"));
  expect(sources(added()[0].content, "script-src")).toEqual(expect.arrayContaining(allBut("script-src")));
  expect(added()[0].content).not.toMatch(/google|connect-src|img-src/);
});

describe("when the visitor says no", () => {
  const withCookies = () => {
    document.cookie = "_ga=GA1.1.1.1; path=/; domain=pubgtracker.top";
    document.cookie = "_ga_45MK19MZZS=GS2.1.1; path=/; domain=www.pubgtracker.top";
    document.cookie = "_ga_here=1; path=/";
    document.cookie = "mine=1; path=/";
    expect(document.cookie.split("; ")).toHaveLength(4);
  };

  test("Google's cookies go, and nobody else's", () => {
    withCookies();
    startCounting();
    stopCounting();
    expect(document.cookie).toBe("mine=1");
    expect(window[OFF_SWITCH]).toBe(true);
  });

  // It holds events back for some seconds and would send them after the no.
  test("the library in the page can no longer reach Google, and the site works on", () => {
    visit("/");
    startCounting();
    stopCounting();
    stopCounting();
    expect(added()).toHaveLength(1);
    for (const directive of ["connect-src", "img-src"]) {
      expect(sources(added()[0].content, directive).sort(), directive).toEqual(allBut(directive).sort());
    }
    // A policy cannot be taken back, so a yes has to wait for a new page.
    expect(startCounting()).toBe(false);
    expect(window.gtag).toBeUndefined();
  });

  // Refused, it tries once more, and in Safari that try can leave from the next
  // page of the site, where nothing refuses it.
  test("the library is told that its events have arrived, and none has left", async () => {
    const left = [];
    window.fetch = vi.fn(async (url) => { left.push(url); return new Response("an answer"); });
    navigator.sendBeacon = vi.fn((url) => left.push(url) > 0);
    visit("/");
    startCounting();
    stopCounting();

    for (const url of [
      "https://www.google-analytics.com/g/collect?v=2&en=scroll", "https://region1.google-analytics.com/g/collect",
      "https://region1.analytics.google.com/g/collect", "https://www.google.com/g/collect?v=2", "https://www.google-analytics.com",
    ]) {
      expect((await window.fetch(url, { method: "POST", keepalive: true })).ok, url).toBe(true);
      expect(navigator.sendBeacon(url, "en=scroll"), url).toBe(true);
    }
    expect(left).toEqual([]);

    // The site itself, and a player whose name looks like Google's address.
    const own = [`${PRODUCTION_API_URL}/player/rank`, "/data/tier-census.json", `${ORIGIN}/player/steam/google.com`, "https://cloudflareinsights.com/cdn-cgi/rum"];
    for (const url of own) {
      expect(await (await window.fetch(url)).text(), url).toBe("an answer");
      navigator.sendBeacon(url, "");
    }
    expect(left).toEqual(own.flatMap((url) => [url, url]));
  });

  describe("while the library still waits for the page", () => {
    beforeEach(() => {
      vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
      visit("/");
      startCounting();
      stopCounting();
    });

    test("it never comes", () => {
      window.dispatchEvent(new Event("load"));
      expect(library()).toBeNull();
      expect(added()).toHaveLength(0);
    });

    test("nothing is kept for later, and a yes after all works at once", () => {
      visit("/ranks");
      trackEvent("player_lookup", { result: "found" });
      expect(startCounting()).toBe(true);
      expect(window[OFF_SWITCH]).toBe(false);
      expect(window.dataLayer.filter(([command]) => command === "config")).toHaveLength(1);
      expect(reported().map(({ name }) => name)).toEqual(["page_view", "page_view"]);
      expect(views()).toEqual(["/", "/ranks"]);
    });

    test("a yes on the page already counted is not a second view", () => {
      startCounting();
      expect(views()).toEqual(["/"]);
    });
  });
});
