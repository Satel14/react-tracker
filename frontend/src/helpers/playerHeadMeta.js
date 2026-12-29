// The head for the routes that carry a parameter, decided from the URL alone.
//
// Pure and dependency-light because the Cloudflare Pages Function in
// frontend/functions/ imports it and runs it on every request under /player/,
// /match/ and /overlay/. It must never reach for the PUBG API: that budget is
// about ten requests a minute, and one crawl of a few hundred player URLs would
// spend the day's quota and take the live site down with it. Everything here
// comes from the path.
//
// Fixed routes are handled at build time instead -- see routeMeta.js.

import { SITE_ORIGIN } from "./routeMeta.js";

const PLATFORMS = new Set(["steam", "xbox", "psn", "kakao", "stadia"]);

// Longer than any real name, and exactly the room a 60-character title has left.
// Not an ASCII whitelist: Kakao names are Korean and Xbox gamertags carry spaces.
const MAX_NAME = 18;

const PLAYER_SUFFIX = " - PUBG stats, ranked RP and match history";

// For the page itself too: an address with an account id names nobody.
export const playerTitle = (name) => `${name}${PLAYER_SUFFIX}`;
export const playerAddress = (platform, name) => `${SITE_ORIGIN}/player/${platform}/${encodeURIComponent(name)}`;

// `heading` is the one line the page shows until the app starts.
const GENERIC = {
  title: "PUBG player stats",
  description:
    "Look up any PUBG player for season stats, ranked RP, recent matches and a replay of each one.",
  robots: "noindex, follow",
  heading: "Loading player stats",
};

// Under one of these prefixes, but in a shape the router has no page for.
const UNROUTED = { ...GENERIC, heading: "Page not found", status: 404 };

const decode = (segment) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    // A malformed escape sequence is not a name.
    return null;
  }
};

// C0/C1 controls, plus the three characters that only ever turn up in an
// attempt to end an attribute or a tag. No real PUBG name carries any of them,
// so refusing them costs nothing and keeps a confident head off garbage.
//
// Written as a codepoint walk rather than a character class: a regex literal
// holding control characters is both unreadable in a diff and a lint error.
const isRejected = (value) => {
  for (const character of value) {
    if (character === "<" || character === ">" || character === '"') return true;
    const code = character.codePointAt(0);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
};

const readName = (segment) => {
  if (!segment) return null;
  const decoded = decode(segment);
  if (decoded === null) return null;
  // Checked before trimming, or a leading newline is quietly washed away and
  // the rest sails through as if it had been a name all along.
  if (isRejected(decoded)) return null;
  const name = decoded.trim();
  if (!name || name.length > MAX_NAME) return null;
  // An account id is how the app addresses a player it could not name; a page
  // for one is a 404 with a straight face, so it gets no player head.
  if (/^account\./i.test(name)) return null;
  return name;
};

export const playerHeadMeta = (pathname) => {
  const path = String(pathname || "").split("?")[0];
  const segments = path.split("/").filter(Boolean);
  const [prefix, rawPlatform, rawName] = segments;

  if (prefix !== "player" && prefix !== "match" && prefix !== "overlay") return null;

  const lowered = String(rawPlatform || "").toLowerCase();
  const platform = lowered === "xbl" ? "xbox" : lowered;

  if (prefix === "match") {
    if (segments.length !== 4 || segments[3].toLowerCase() !== "replay") {
      return { ...UNROUTED, title: "PUBG match replay" };
    }
    if (!PLATFORMS.has(platform)) {
      return { ...GENERIC, title: "PUBG match replay", heading: "Loading the replay" };
    }
    return {
      title: "PUBG match replay - map, drops and the final circle",
      description:
        "Watch this PUBG match play out: every drop, the shrinking blue zone, kill feed and where each squad fell.",
      // Worth reading and worth sharing, but a match id is not a query anyone
      // types, and the URL space grows by one per match forever.
      robots: "noindex, follow",
      canonical: `${SITE_ORIGIN}/match/${platform}/${segments[2]}/replay`,
      heading: "Loading the replay",
    };
  }

  if (segments.length !== 3) return UNROUTED;

  if (prefix === "overlay") {
    // A transparent panel meant to be a browser source in OBS. It is chrome for
    // a stream, not a page: never a search result, and nothing on it until the
    // stats are there.
    return {
      ...GENERIC,
      heading: null,
      title: "PUBG stats overlay for OBS",
      description:
        "A compact live stats panel meant to be used as a browser source in OBS while streaming PUBG.",
      robots: "noindex, nofollow",
    };
  }

  if (!PLATFORMS.has(platform)) return GENERIC;

  const name = readName(rawName);
  if (!name) return GENERIC;

  return {
    title: playerTitle(name),
    description: `Season stats, ranked RP, K/D, win rate and recent matches for ${name} on PUBG, with a replay of every match.`,
    // Indexing an unbounded, user-generated URL space is how a small site earns
    // a thin-content problem, and nothing here can tell a real player from a
    // typo without spending PUBG quota. follow, so the crawler still walks
    // through to the pages that are worth indexing.
    robots: "noindex, follow",
    canonical: playerAddress(platform, name),
    heading: GENERIC.heading,
  };
};

export default playerHeadMeta;
