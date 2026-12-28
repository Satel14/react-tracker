const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { getPlayerSteamNameByUrl } = require("./getPlayerSteamNameByUrl");
const { failureCode } = require("./failure");

const STEAM_ID = "76561198000000001";
const NOTHING = { name: null, steamId: null };

const realFetch = global.fetch;
let asked;
let answers;

const xml = (inside) => new Response(`<?xml version="1.0"?><profile>${inside}</profile>`);
const profile = (customUrl) =>
  xml(`<steamID64>${STEAM_ID}</steamID64><steamID><![CDATA[Some One]]></steamID><customURL><![CDATA[${customUrl}]]></customURL>`);
const redirect = (location) => new Response(null, { status: 302, headers: { location } });

beforeEach(() => {
  asked = [];
  answers = [];
  global.fetch = async (url, options) => {
    asked.push(String(url));
    assert.equal(options.redirect, "manual", "nobody follows a redirect unseen");
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer ?? profile("coolname");
  };
});
afterEach(() => { global.fetch = realFetch; });

test("every way to write a profile's address asks Steam for the same page", async () => {
  const ways = [
    "https://steamcommunity.com/id/coolname",
    "http://steamcommunity.com/id/coolname",
    "steamcommunity.com/id/coolname",
    "www.steamcommunity.com/id/coolname/",
    "steamcommunity.com:443/id/coolname",
    "steamcommunity.com/id/coolname?from=https://www.pubgtracker.top",
    "  https://steamcommunity.com/id/coolname  ",
    "https://ru.steamcommunity.com/id/coolname",
    "https://steamcommunity.com/id/coolname?l=english",
    "https://steamcommunity.com/id/coolname#about",
    "https://steamcommunity.com/id/coolname/games/?tab=all",
    "HTTPS://SteamCommunity.com/ID/coolname",
    "https://someone:secret@steamcommunity.com/id/coolname",
  ];
  for (const text of ways) {
    asked = [];
    assert.deepEqual(await getPlayerSteamNameByUrl(text), { name: "coolname", steamId: STEAM_ID }, text);
    assert.deepEqual(asked, ["https://steamcommunity.com/id/coolname/?xml=1"], text);
  }

  asked = [];
  await getPlayerSteamNameByUrl(`steamcommunity.com/profiles/${STEAM_ID}/inventory/#730`);
  assert.deepEqual(asked, [`https://steamcommunity.com/profiles/${STEAM_ID}/?xml=1`]);
});

test("nothing but a Steam profile is asked about", async () => {
  const others = [
    "http://169.254.169.254/latest/meta-data/",
    "https://169.254.169.254/id/coolname",
    "https://evil.example/?x=steamcommunity.com/id/coolname",
    "https://steamcommunity.com.evil.example/id/coolname",
    "https://steamcommunity.com@evil.example/id/coolname",
    "https://notsteamcommunity.com/id/coolname",
    "https://steamcommunity.com/groups/coolname",
    "https://steamcommunity.com/linkfilter/?url=http://evil.example",
    "https://steamcommunity.com/profiles/123",
    `https://steamcommunity.com/profiles/${STEAM_ID}1`,
    "https://steamcommunity.com/id/cool%2f..%2f..%2fname",
    "https://steamcommunity.com/id/",
    "https://steamcommunity.com",
    "ftp://steamcommunity.com/id/coolname",
    "file:///etc/passwd",
    "javascript:alert(1)//steamcommunity.com/id/coolname",
    "not a url",
    "",
    null,
  ];
  for (const text of others) assert.deepEqual(await getPlayerSteamNameByUrl(text), NOTHING, String(text));
  assert.deepEqual(asked, []);
});

test("a numeric profile that moved to its custom address is followed there", async () => {
  answers = [redirect("https://steamcommunity.com/id/kolya_ua?xml=1"), profile("kolya_ua")];

  assert.deepEqual(await getPlayerSteamNameByUrl(`https://steamcommunity.com/profiles/${STEAM_ID}`), { name: "kolya_ua", steamId: STEAM_ID });
  assert.deepEqual(asked, [`https://steamcommunity.com/profiles/${STEAM_ID}/?xml=1`, "https://steamcommunity.com/id/kolya_ua/?xml=1"]);
});

test("a redirect to anything but a profile is not followed", async () => {
  const targets = ["http://127.0.0.1/internal", "https://evil.example/id/coolname", "//evil.example/id/coolname", "/login/home/", "http://[", null];
  for (const location of targets) {
    asked = [];
    answers = [location ? redirect(location) : new Response(null, { status: 302 })];
    await assert.rejects(getPlayerSteamNameByUrl("https://steamcommunity.com/id/coolname"), Error, location);
    assert.equal(asked.length, 1, location);
  }
});

test("two redirects are enough", async () => {
  answers = Array.from({ length: 9 }, (_, i) => redirect(`/id/name${i}`));
  await assert.rejects(getPlayerSteamNameByUrl("https://steamcommunity.com/id/coolname"));
  assert.equal(asked.length, 3);
});

test("a custom address that looks like a number stays as it is written", async () => {
  for (const name of ["007", "1e5", "0x1F4", "true", "00"]) {
    answers = [profile(name)];
    assert.equal((await getPlayerSteamNameByUrl(`https://steamcommunity.com/id/${name}`)).name, name);
  }
});

test("the number of an account is never passed off as a name", async () => {
  for (const body of [profile(""), xml(`<steamID64>${STEAM_ID}</steamID64>`), profile(STEAM_ID)]) {
    answers = [body];
    assert.deepEqual(await getPlayerSteamNameByUrl(`https://steamcommunity.com/profiles/${STEAM_ID}`), { name: null, steamId: STEAM_ID });
  }
});

test("a private profile does not repeat its custom address, but the link has it", async () => {
  const closed = () => xml(`<steamID64>${STEAM_ID}</steamID64><privacyState>private</privacyState>`);
  answers = [closed()];
  assert.deepEqual(await getPlayerSteamNameByUrl("https://steamcommunity.com/id/kolya_ua/"), { name: "kolya_ua", steamId: STEAM_ID });

  answers = [redirect("/id/kolya_ua/"), closed()];
  assert.deepEqual(await getPlayerSteamNameByUrl(`https://steamcommunity.com/profiles/${STEAM_ID}`), { name: "kolya_ua", steamId: STEAM_ID });
});

test("a profile Steam does not know has neither", async () => {
  for (const body of ["<response><error><![CDATA[The specified profile could not be found.]]></error></response>", "<!DOCTYPE html><html><body>Sorry</body></html>", ""]) {
    answers = [new Response(body)];
    assert.deepEqual(await getPlayerSteamNameByUrl("https://steamcommunity.com/id/coolname"), NOTHING);
  }
});

test("an answer that did not come is said to be Steam's", async () => {
  const cases = [
    [new Response("", { status: 503 }), "unavailable"],
    [new Response("", { status: 429 }), "rate_limited"],
    [new TypeError("fetch failed"), "unavailable"],
    [new DOMException("The operation was aborted due to timeout", "TimeoutError"), "unavailable"],
  ];
  for (const [answer, code] of cases) {
    answers = [answer];
    await assert.rejects(
      getPlayerSteamNameByUrl("https://steamcommunity.com/id/coolname"),
      (e) => failureCode(e) === code && /Steam/.test(e.message),
    );
  }
});
