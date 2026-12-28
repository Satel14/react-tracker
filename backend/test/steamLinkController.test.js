const { test } = require("node:test");
const assert = require("node:assert/strict");
const { getPlayerSteamName } = require("../controllers/player");

const STEAM_ID = "76561198000000001";

const ask = async (t, text, body) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response(body));
  const res = {
    status(code) { this.code = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await getPlayerSteamName({ method: "POST", path: "/api/player/steamid", body: { text } }, res);
  return { ...res, asked: upstream.mock.callCount() };
};

test("a link answers with the custom name and the number, each in its own field", async (t) => {
  const { code, body } = await ask(t, "steamcommunity.com/id/kolya_ua", `<profile><steamID64>${STEAM_ID}</steamID64><customURL>kolya_ua</customURL></profile>`);
  assert.equal(code, 200);
  assert.deepEqual(body, { status: 200, data: "kolya_ua", steamId: STEAM_ID });
});

test("a profile without a custom name has no data, only the number", async (t) => {
  const { body } = await ask(t, `https://steamcommunity.com/profiles/${STEAM_ID}`, `<profile><steamID64>${STEAM_ID}</steamID64></profile>`);
  assert.deepEqual(body, { status: 200, data: null, steamId: STEAM_ID });
});

test("text that is not a link has neither and costs no request", async (t) => {
  const { body, asked } = await ask(t, "kolya_ua", "");
  assert.deepEqual(body, { status: 200, data: null, steamId: null });
  assert.equal(asked, 0);
});
