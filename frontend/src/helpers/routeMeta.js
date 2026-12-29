// Per-route <head> copy for the static shells the prerenderHead plugin in
// vite.config.js writes after a build. Pure and dependency-free on purpose: the
// build imports it, and so does the Pages Function that heads /player/... --
// one table rather than two copies drifting apart.
//
// `file` is flat -- build/help.html, not build/help/index.html. Cloudflare Pages
// serves a flat file at its extension-less path with a 200, while a directory
// index 308s to /help/, which would point every self-referencing canonical at a
// redirect and turn the sitemap entries into redirects too.
//
// /404 is deliberately absent. A top-level 404.html is what tells Pages the
// project is NOT a single-page app, and it then stops mapping unmatched paths to
// the shell -- every /player/... and /match/... deep link would 404. The route
// exists in the router; it just must never become a file.

import { ARTICLE_SEASON } from "./articleSeason.js";

export const SITE_ORIGIN = "https://www.pubgtracker.top";

export const canonicalFor = (path) => `${SITE_ORIGIN}${path}`;

export const ROUTE_META = [
  {
    path: "/",
    nav: "PUBG Tracker",
    file: "index.html",
    // Keep the existing descriptive title while improving the hero and snippet.
    title: "PUBG Tracker - Player Stats & Leaderboards",
    description:
      "Track PUBG stats on Steam, Xbox and PlayStation. Search by nickname to view K/D, ranked RP, match history and replays. No sign-up required.",
    sitemap: true,
    // No hand-written stub -- and no longer "no body at all", which is what
    // this comment used to say. The homepage does ship prose: prerenderBody
    // renders its HomeIntro component into this file, and because the file is
    // also what Pages serves for /player/..., /match/... and every mistyped
    // URL, that prose rides along to all of them. What made it safe was
    // pageHeadMeta marking every unmatched path noindex with no canonical.
    // The flag only decides the stub, and an article supersedes it.
    body: false,
  },
  {
    path: "/leaderboards",
    nav: "Ranked leaderboards",
    file: "leaderboards.html",
    title: "PUBG ranked leaderboards by region",
    description:
      "Top ranked PUBG players by RP for the current season, split by region and game mode, read straight from the official PUBG API.",
    h1: "PUBG ranked leaderboards",
    intro:
      "The current season's top ranked players by RP, by region and game mode, straight from the official PUBG API.",
    sitemap: true,
    body: true,
  },
  {
    path: "/help",
    nav: "How to look up stats",
    file: "help.html",
    title: "How to look up PUBG stats",
    description:
      "Answers to the questions we get most: finding a player by nickname, when a Steam URL works, what each number means, and why a profile can be empty.",
    h1: "How to look up PUBG stats",
    intro:
      "Short answers to the questions we get most: finding a player, reading the numbers, and what to do when a profile will not load.",
    sitemap: true,
    body: true,
  },
  {
    path: "/ranks",
    nav: "PUBG ranks explained",
    file: "ranks.html",
    // The season comes from articleSeason.js so the head cannot name one season
    // while the prose describes another. Nothing else here is season-specific:
    // an update number in the description would need rewriting every quarter
    // for no gain, and the distribution is now in the file rather than promised.
    title: `PUBG Ranks in Order: 8 Tiers, PC & Console (Season ${ARTICLE_SEASON})`,
    description: `Bronze to Survivor: all eight PUBG: BATTLEGROUNDS ranks in order on PC and console in Season ${ARTICLE_SEASON}, and the share of Steam ranked players in each tier.`,
    h1: "PUBG ranks explained: tiers, RP and Survivor",
    intro: "Eight tiers, one RP number shared across party types and perspectives, and a top tier you can lose overnight \u2014 this is the ranked system as it stands on 4 November 2026, sourced to KRAFTON's patch notes and official posts, with every exception labelled.",
    sitemap: true,
    body: true,
  },
  // No season number in this head, unlike /ranks. The page's numbers are dated
  // by the snapshot and its season is named in the body from the data, so a
  // season in the title would need the same rollover guard for no gain.
  {
    path: "/rank-points",
    nav: "Rank points",
    file: "rank-points.html",
    title: "Is Your PUBG RP Good? Measured Rank Point Standings",
    description:
      "What a PUBG rank point total is worth, measured from a daily sample of ranked lobbies: the RP at nine cuts of the ladder, and where any number lands.",
    h1: "Is your PUBG RP good?",
    intro:
      "The rank points at each cut of the ladder, measured from a daily sample of ranked lobbies — and where a given number lands among them.",
    sitemap: true,
    body: true,
  },
  // No season number in this head either, for the same reason as above: the
  // page dates itself from the snapshot rather than from a title that would
  // need editing every rollover. No `nav` key: the header has no room for a
  // third item (see NAV_ORDER's comment below).
  {
    path: "/ranked-lobbies",
    file: "ranked-lobbies.html",
    title: "Who Shares Your PUBG Ranked Lobby? Measured Tier Mix",
    description:
      "Which tiers actually share a PUBG ranked lobby with yours, measured from a daily sample of the ranked ladder.",
    h1: "Who's really in your PUBG ranked lobby?",
    intro:
      "PUBG puts ranked players into lobbies by rating, but it never says how wide that net is cast. This page reads it off a measured sample: for a player sitting in a given tier, the tiers of the other players who turned up in the same lobby.",
    sitemap: true,
    body: true,
  },
  // No season number and no `nav` key either, for the two reasons above: the
  // page dates itself from the snapshot, and the header has no room for a third
  // item (see NAV_ORDER's comment below).
  {
    path: "/stats-by-rank",
    file: "stats-by-rank.html",
    title: "PUBG Stats by Rank: What Each Tier Actually Does in a Match",
    description:
      "Average damage, kills, minutes alive and finishing position for each PUBG ranked tier, measured from a daily sample of ranked lobbies.",
    h1: "What does a PUBG player of your rank actually do?",
    intro:
      "What players of each ranked tier do in a single match: damage, kills, minutes alive and teams beaten, measured from a daily random sample of ranked lobbies.",
    sitemap: true,
    body: true,
  },
  // The same article, rendered from the ua dictionary. `translationOf` is what
  // pairs the two: it drives the hreflang set, the language switch and the
  // sitemap entry, so a twin cannot exist half-wired.
  //
  // The path segment is /ua/ because that is the form people recognise; `lang`
  // is uk because that is the ISO code, and hreflang accepts no other spelling.
  {
    path: "/ua/ranks",
    nav: "Як влаштовані ранги PUBG",
    file: "ua/ranks.html",
    lang: "uk",
    translations: "ua",
    translationOf: "/ranks",
    title: `Ранги PUBG: тіри, RP і Survivor (сезон ${ARTICLE_SEASON})`,
    description: `Рейтингова система PUBG у сезоні ${ARTICLE_SEASON}: усі вісім тірів за порядком, як RP нараховується й списується, Survivor, затухання RP і виміряний розподіл за тірами.`,
    h1: "Ранги PUBG: як влаштовані тіри, RP і Survivor",
    intro:
      "Вісім тірів, одне спільне RP і найвищий тір, який можна втратити за одну ніч — як рейтингова система працює зараз.",
    sitemap: true,
    body: true,
  },
  {
    path: "/ua/rank-points",
    file: "ua/rank-points.html",
    lang: "uk",
    translations: "ua",
    translationOf: "/rank-points",
    title: "Чи добре твоє RP у PUBG? Виміряні рівні рейтингових балів",
    description:
      "Скільки вартий рейтинговий бал у PUBG, виміряно з добової вибірки рейтингових лобі: RP на дев'яти зрізах ладдера і куди потрапляє будь-яке число.",
    h1: "Чи добре твоє RP у PUBG?",
    intro:
      "Скільки RP на кожному зрізі ладдера, виміряно з добової вибірки рейтингових лобі — і куди серед них потрапляє конкретне число.",
    sitemap: true,
    body: true,
  },
  // No season number in this head either, and no `nav` key: the header has no
  // room for a third item (see NAV_ORDER's comment below).
  {
    path: "/ua/ranked-lobbies",
    file: "ua/ranked-lobbies.html",
    lang: "uk",
    translations: "ua",
    translationOf: "/ranked-lobbies",
    title: "Хто насправді в рейтинговому лобі PUBG? Склад тірів",
    description:
      "Які тіри насправді ділять рейтингове лобі з твоїм, виміряно з добової вибірки матчів по всіх восьми тірах драбини.",
    h1: "Хто насправді сидить у твоєму рейтинговому лобі PUBG?",
    intro:
      "PUBG розподіляє рейтингових гравців по лобі за рейтингом, але ніде не каже, наскільки широко закинуто цю сітку. Ця сторінка читає це з виміряної вибірки: для гравця з певного тіру — тіри інших гравців, які опинилися з ним в одному лобі.",
    sitemap: true,
    body: true,
  },
  {
    path: "/ua/stats-by-rank",
    file: "ua/stats-by-rank.html",
    lang: "uk",
    translations: "ua",
    translationOf: "/stats-by-rank",
    title: "Статистика PUBG за рангами: що робить кожен тір у матчі",
    description:
      "Середня шкода, вбивства, хвилини життя і місце у фініші для кожного рейтингового тіру PUBG, виміряно з добової вибірки рейтингових лобі.",
    h1: "Що насправді робить у матчі гравець твого рангу?",
    intro:
      "Що гравці кожного рейтингового тіру роблять за один матч: шкода, вбивства, хвилини життя і скільки команд обійшли. Виміряно з добової випадкової вибірки рейтингових лобі.",
    sitemap: true,
    body: true,
  },
  {
    path: "/privacy",
    file: "privacy.html",
    title: "Privacy: What PUBG Tracker Keeps and Who Gets It",
    description:
      "What stays in your browser, what our server keeps, which companies see something when you use PUBG Tracker, and how to ask for removal.",
    h1: "What this site keeps and who gets it",
    intro:
      "There are no accounts here. Still, the site keeps a few things, and a few other companies see something when you use it. This is what and why.",
    sitemap: true,
    body: true,
  },
  {
    path: "/ua/privacy",
    file: "ua/privacy.html",
    lang: "uk",
    translations: "ua",
    translationOf: "/privacy",
    title: "Приватність: що зберігає PUBG Tracker і хто це отримує",
    description:
      "Що лишається у твоєму браузері, що зберігає наш сервер, які компанії щось бачать, коли ти користуєшся сайтом, і як попросити щось видалити.",
    h1: "Що зберігає цей сайт і хто це отримує",
    intro:
      "Акаунтів тут немає. Та дещо сайт усе ж зберігає, і дещо бачать інші компанії, коли ним користуються. Ось що саме й навіщо.",
    sitemap: true,
    body: true,
  },
  // The three below render an empty state for anyone who is not the visitor who
  // filled them in, so they are given a head to stop them being read as copies
  // of the homepage -- and told not to be indexed, because there is nothing on
  // them to index.
  {
    path: "/favorites",
    file: "favorites.html",
    title: "Your saved PUBG players",
    description:
      "The PUBG players you have saved on this device, with the current season's rank and form for each, ready to open in one tap.",
    h1: "Your saved PUBG players",
    intro:
      "Players you save are kept on this device, so this list is yours alone and starts out empty.",
    robots: "noindex, follow",
    body: true,
  },
  {
    path: "/compare",
    file: "compare.html",
    title: "Compare two PUBG players",
    description:
      "Put two PUBG profiles side by side: K/D, win rate, damage dealt, ranked RP and recent matches for the current season.",
    h1: "Compare two PUBG players",
    intro:
      "Pick two players from your favourites and read the season side by side, stat for stat.",
    robots: "noindex, follow",
    body: true,
  },
  {
    path: "/player",
    file: "player.html",
    title: "Find a PUBG player",
    description:
      "Search any PUBG profile by in-game nickname on Steam, Xbox or PlayStation: season stats, ranked progress, recent matches and replays.",
    h1: "Find a PUBG player",
    intro:
      "Enter the nickname exactly as it is written in the game to pull up the current season.",
    robots: "noindex, follow",
    body: true,
  },
  {
    path: "/bugreport",
    file: "bugreport.html",
    title: "Report a problem with a stat",
    description:
      "Something wrong with a profile, a match or a number? Describe what you saw and it goes straight to whoever can fix it.",
    h1: "Report a problem",
    intro:
      "Tell us what you expected and what you got instead. A player name and a rough time are usually enough to find it.",
    robots: "noindex, follow",
    body: true,
  },
];

// The links every prerendered shell carries. Nothing in the raw HTML links
// anywhere otherwise -- the navbar's anchors are rendered by React -- so a
// crawler that does not run JS can only find pages through the sitemap.
//
// Reading order is stated here rather than inherited from the table above,
// which is ordered indexable-first for its own reasons. Membership follows
// the sitemap: a route linked from every page ought to be one we are willing
// to have indexed, and renderHead.test.js pins exactly that.
// /rank-points is deliberately absent, and it is the one entry that has been
// tried and taken back out. Measured on a 1200px .app container: the right-hand
// menu has to fit between the centred logo and the theme switcher, which is
// 313px, and a third item makes it 441px in English and 500px in Ukrainian. The
// header had three pixels of clearance with two items, so there is no room to
// find -- dropping the icons, shrinking the logo and tightening the padding were
// each measured and none of them closes a 136px overlap, let alone Ukrainian's
// 194px. The route keeps its `nav` label for the day the header is rebuilt.
// Until then the page is reached from the /ranks distribution section, from
// every player page's percentile line, and from the sitemap.
// /ranked-lobbies is absent for the same reason, and does not even keep a
// `nav` label -- it was never in the running for the header, so there is no
// day it is waiting for. It is reached from /ranks and from RankPercentile.jsx.
const NAV_ORDER = ["/", "/leaderboards", "/ranks", "/help"];

export const NAV_ROUTES = NAV_ORDER.map((path) => {
  const route = ROUTE_META.find((item) => item.path === path);
  if (!route?.nav) throw new Error(`routeMeta: ${path} is in the nav but has no label`);
  return route;
});

export const routeMetaFor = (path) => ROUTE_META.find((route) => route.path === path);

// The pages that are the same article in different languages, or null when a
// path has no twin. The English row is the group's default: it is the one a
// reader with no matching language should land on.
const languageGroupFor = (path) => {
  const route = routeMetaFor(path);
  if (!route) return null;
  const defaultPath = route.translationOf || path;
  const members = ROUTE_META.filter(
    (item) => item.path === defaultPath || item.translationOf === defaultPath,
  );
  return members.length > 1 ? { defaultPath, members } : null;
};

// Google reads an hreflang set as a claim about a group of pages and ignores
// the whole group unless every page in it names every other -- including
// itself. So the set is built once and emitted verbatim on each member.
export const alternatesFor = (path) => {
  const group = languageGroupFor(path);
  if (!group) return [];
  return [
    ...group.members.map((item) => ({
      hreflang: item.lang || "en",
      href: canonicalFor(item.path),
    })),
    { hreflang: "x-default", href: canonicalFor(group.defaultPath) },
  ];
};

// Where the language switch should go from `path`, or null when this page has
// no version in that language -- or is already the one asked for.
export const translationFor = (path, language) => {
  const group = languageGroupFor(path);
  if (!group) return null;
  const wanted = group.members.find((item) => (item.translations || "en") === language);
  return wanted && wanted.path !== path ? wanted.path : null;
};

// The language a URL commits to, or null when it leaves the choice to the
// visitor. Read from the table rather than parsed out of the path: a /ua/
// prefix means nothing unless there is a page behind it.
//
// Both halves of a pair commit. /ranks is the English page, not the page with
// no opinion -- read the other way, a reader who had once picked Ukrainian in
// the dropdown clicked "Read in English" and was handed Ukrainian anyway.
export const languageForPath = (path) => {
  const route = routeMetaFor(path);
  if (!route) return null;
  if (route.translations) return route.translations;
  return languageGroupFor(path) ? "en" : null;
};
