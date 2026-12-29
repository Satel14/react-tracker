const { XMLParser } = require("fast-xml-parser");

const REQUEST_TIMEOUT_MS = 8 * 1000;
const MAX_REDIRECTS = 2;
const PROFILE_PATH = /^\/(id|profiles)\/([\w-]+)(?:\/|$)/i;
const CUSTOM_NAME = /^[\w-]{2,64}$/;
const STEAM_ID = /^\d{17}$/;

const failure = (message, details) => Object.assign(new Error(message), details);

// The two parts of a profile link that matter, or null for any other text.
function profileOf(text, base) {
  let url;
  try {
    url = new URL(text, base);
  } catch (_e) {
    return null;
  }
  const { protocol, hostname, pathname } = url;
  if (protocol !== "https:" && protocol !== "http:") return null;
  if (hostname !== "steamcommunity.com" && !hostname.endsWith(".steamcommunity.com")) return null;

  const [, section, name] = PROFILE_PATH.exec(pathname) || [];
  const isCustom = section?.toLowerCase() === "id";
  if (!name || !(isCustom ? CUSTOM_NAME : STEAM_ID).test(name)) return null;
  return { isCustom, name, url: `https://steamcommunity.com/${isCustom ? "id" : "profiles"}/${name}/?xml=1` };
}

const fromText = (text) => {
  const link = typeof text === "string" ? text.trim() : "";
  return profileOf(/^[a-z]+:\/\//i.test(link) ? link : `https://${link}`);
};

// A numeric profile redirects to its custom address. Each step has to be a
// profile again, so Steam cannot send this server anywhere else.
async function readProfile(first) {
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let profile = first;
  for (let redirects = 0; profile && redirects <= MAX_REDIRECTS; redirects += 1) {
    let response;
    try {
      response = await fetch(profile.url, { signal, redirect: "manual" });
      if (response.ok) return { profile, xml: await response.text() };
    } catch (cause) {
      throw failure("Steam did not answer. Please try again in a minute.", { unreachable: true, cause });
    }
    const { status } = response;
    if (status < 300 || status >= 400) throw failure(`Steam profile request failed: ${status}`, { status });
    const target = response.headers.get("location");
    profile = target && profileOf(target, profile.url);
  }
  throw new Error("Steam did not lead to a profile");
}

// Values stay text: a custom address may be 007.
const parser = new XMLParser({ parseTagValue: false });

module.exports.getPlayerSteamNameByUrl = async (text) => {
  const asked = fromText(text);
  if (!asked) return { name: null, steamId: null };

  const { profile, xml } = await readProfile(asked);
  const { customURL, steamID64 } = parser.parse(xml)?.profile || {};
  if (!STEAM_ID.test(steamID64)) return { name: null, steamId: null };

  // A private profile leaves its custom address out.
  const name = customURL || (profile.isCustom ? profile.name : "");
  return { name: CUSTOM_NAME.test(name) && !STEAM_ID.test(name) ? name : null, steamId: steamID64 };
};
