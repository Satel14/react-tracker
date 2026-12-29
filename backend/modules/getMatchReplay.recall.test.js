const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseReplayTelemetry } = require("./getMatchReplay");
const { decodePositions } = require("./replay/positions");

// Players killed and brought back by a recall. Kills, landings and exits carry
// only _D, as in real files, and _D runs 7 s ahead of the clock in the samples.
const iso = (t) => new Date(Date.UTC(2026, 11, 20, 18, 0, t + 7)).toISOString();
const at = (x, y) => ({ x: x * 100, y: y * 100, z: 0 });
const who = (id, teamId) => (x, y, health = 100, extra = {}) =>
  ({ accountId: `account.${id}`, name: id, teamId, health, location: at(x, y), ...extra });
const me = who("me", 1);
const foe = who("foe", 2);

const sample = (t, character, extra = {}) =>
  ({ _T: "LogPlayerPosition", _D: iso(t), elapsedTime: t, common: { isGame: 1 }, character, ...extra });
const walk = (from, to, x, y) => {
  const out = [];
  for (let t = from; t <= to; t += 10) out.push(sample(t, me(x, y)));
  return out;
};
// A body reports its place for a minute, with no health left.
const body = (diedAt, x, y) => [6, 16, 26, 36, 46, 56].map((late) => sample(diedAt + late, me(x, y, 0)));
const kill = (t, victim) => ({
  _T: "LogPlayerKillV2", _D: iso(t), killer: foe(3050, 3000), victim,
  killerDamageInfo: { damageCauserName: "WeapAK47_C", distance: 3000 },
});
const landing = (t, character) => ({ _T: "LogParachuteLanding", _D: iso(t), character, distance: 100 });

const watcher = [];
for (let t = 10; t <= 1700; t += 10) watcher.push(sample(t, foe(3050, 3000)));
const start = {
  _T: "LogMatchStart", _D: iso(0),
  characters: [me(0, 0), foe(0, 0)].map((character) => ({ character })),
};
const firstLife = [
  landing(120, me(3000, 3000)),
  ...walk(130, 390, 3000, 3000),
  kill(400, me(3040, 3010, 0)),
  ...body(400, 3040, 3010),
];

const play = (...events) => {
  const replay = parseReplayTelemetry([start, ...watcher, ...events.flat()], {
    matchAttributes: { mapName: "Baltic_Main", duration: 1710 }, accountId: "account.me",
  });
  const player = replay.players.find((p) => p.name === "me");
  return { replay, player, track: decodePositions(player.positions) };
};

test("the format says that players can come back", () => {
  assert.equal(play(firstLife).replay.format, 8);
});

test("killed once and for all", () => {
  const { player, track } = play(firstLife);
  assert.equal(player.out, undefined);
  assert.equal(player.deathTime, 400);
  assert.deepEqual(track.at(-1), { t: 400, x: 3040, y: 3010, h: 0, f: 0 }, "the track ends at the place of death");
});

test("comes back and survives", () => {
  const { player, track } = play(firstLife, walk(700, 1700, 6000, 6000));
  assert.deepEqual(player.out, [[400, 700]]);
  assert.equal(player.deathTime, null);
  assert.deepEqual(track.filter((s) => s.t > 380 && s.t < 720).map((s) => [s.t, s.x, s.h]), [
    [390, 3000, 100], [400, 3040, 0], [700, 6000, 100], [710, 6000, 100],
  ], "nothing of the body is left between the two");
});

test("comes back and dies again", () => {
  const { player, track } = play(firstLife, walk(700, 1200, 6000, 6000), kill(1205, me(6020, 6000, 0)), body(1205, 6020, 6000));
  assert.deepEqual(player.out, [[400, 700]]);
  assert.equal(player.deathTime, 1205);
  assert.deepEqual([track.at(-1).t, track.at(-1).x], [1205, 6020]);
});

test("dies three times and wins", () => {
  const { player } = play(
    firstLife,
    walk(700, 800, 6000, 6000), kill(805, me(6000, 6000, 0)), body(805, 6000, 6000),
    walk(1000, 1100, 2000, 2000), kill(1105, me(2000, 2000, 0)),
    walk(1300, 1700, 5000, 5000),
  );
  assert.deepEqual(player.out, [[400, 700], [805, 1000], [1105, 1300]]);
  assert.equal(player.deathTime, null);
});

test("a death reported twice is one death", () => {
  const { player, track } = play(firstLife, kill(405, me(3040, 3010, 0)));
  assert.equal(player.out, undefined);
  assert.equal(player.deathTime, 400);
  assert.equal(track.at(-1).t, 400);

  assert.deepEqual(play(firstLife, kill(405, me(3040, 3010, 0)), walk(700, 1700, 6000, 6000)).player.out, [[400, 700]]);
});

test("dies while disconnected", () => {
  const gone = play([...walk(130, 300, 3000, 3000), kill(700, me(3000, 3000, 0))]);
  assert.equal(gone.player.deathTime, 700);
  assert.deepEqual(gone.track.slice(-2).map((s) => [s.t, s.h]), [[300, 100], [700, 0]]);

  const neverMoved = play([landing(120, me(4838, 7384)), kill(865, me(4838, 7384, 0))]);
  assert.equal(neverMoved.player.deathTime, 865);
  assert.deepEqual(neverMoved.track, [{ t: 865, x: 4838, y: 7384, h: 0, f: 0 }]);
});

test("the redeploy event marks the return before the first position arrives", () => {
  const redeploy = { _T: "LogPlayerRedeploy", _D: iso(693), character: me(5900, 6000) };
  const { player, track } = play(firstLife, redeploy, walk(700, 1700, 6000, 6000));
  assert.deepEqual(player.out, [[400, 693]]);
  assert.deepEqual(track.find((s) => s.t === 693), { t: 693, x: 5900, y: 6000, h: 100, f: 0 });

  const placeless = { ...redeploy, character: { ...me(0, 0), location: at(0, 0) } };
  assert.equal(play(firstLife, placeless, walk(700, 1700, 6000, 6000)).track.find((s) => s.t === 693).x, 6000,
    "without a place of its own it takes the next one");
});

test("somebody who comes back without a connection is seen landing", () => {
  for (const vehicleId of ["RedeployAircraft_Tiger_C", "TransportAircraft_Tiger_C"]) {
    const exit = { _T: "LogVehicleLeave", _D: iso(710), character: me(5000, 5000), vehicle: { vehicleId } };
    const { player } = play(firstLife, exit, landing(760, me(5100, 5100)), kill(1300, me(5100, 5100, 0)));
    assert.deepEqual(player.out, [[400, 710]], vehicleId);
    assert.equal(player.deathTime, 1300);
  }
  assert.deepEqual(play(firstLife, landing(760, me(5100, 5100))).player.out, [[400, 760]], "the parachute alone will do");
});

test("a last step that the two clocks put after the death is not a return", () => {
  const { player } = play(firstLife, sample(402, me(3090, 3010)));
  assert.equal(player.out, undefined);
  assert.equal(player.deathTime, 400);
});

test("a body is known by its health when nobody noted where it fell", () => {
  const { player } = play([...walk(130, 390, 3000, 3000), kill(400, { ...me(0, 0, 0), location: null }), ...body(400, 3040, 3010)]);
  assert.equal(player.out, undefined);
  assert.equal(player.deathTime, 400);
});

test("a body that still claims health does not come back to life", () => {
  const { player } = play(firstLife.filter((e) => e.character?.health !== 0), body(400, 3041, 3011).map((e) => ({ ...e, character: { ...e.character, health: 100 } })));
  assert.equal(player.out, undefined);
  assert.equal(player.deathTime, 400);
});

test("only the first drop is a landing spot, a later descent is not", () => {
  const recalled = [landing(760, me(6000, 6000)), ...walk(700, 1700, 6000, 6000)];
  const { replay, player } = play(firstLife, recalled);
  assert.deepEqual(replay.landings.map((l) => [l.a, l.t]), [["account.me", 120]]);
  assert.equal(player.landTime, 120);

  const unseen = play(firstLife.slice(1), recalled);
  assert.deepEqual(unseen.replay.landings, [], "the first landing is missing, the second is no substitute");
  assert.equal(unseen.player.landTime, null);
});

test("a killed player ends at the place of death, not at the last sample before it", () => {
  const { track } = play([...walk(130, 390, 3000, 3000), kill(399, me(3054, 3000, 0))]);
  assert.deepEqual([track.at(-1).t, track.at(-1).x], [399, 3054]);
  assert.equal(track.at(-2).x, 3000);
});
