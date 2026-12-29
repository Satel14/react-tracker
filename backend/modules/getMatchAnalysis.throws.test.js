const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyseTelemetry } = require("./getMatchAnalysis");

const actor = (accountId, name, x = 100000, y = 100000) => ({
  accountId, name, teamId: 10, health: 100, location: { x, y, z: 0 },
  isInBlueZone: false, isInVehicle: false, isDBNO: false,
});

const telemetry = [
  { _T: "LogMatchStart", characters: [{ character: { accountId: "account.me", name: "Me", teamId: 10 } }] },
  // Two frags of mine, one of which damaged somebody, plus a smoke.
  { _T: "LogPlayerUseThrowable", elapsedTime: 30, attackId: 1,
    attacker: actor("account.me", "Me"), weapon: { itemId: "Item_Weapon_Grenade_C" } },
  { _T: "LogPlayerTakeDamage", elapsedTime: 31, attackId: 1, damage: 55,
    attacker: actor("account.me", "Me"), victim: actor("account.foe", "Foe", 104200, 100000),
    damageTypeCategory: "Damage_Explosion_Grenade", damageCauserName: "ProjGrenade_C" },
  { _T: "LogPlayerUseThrowable", elapsedTime: 40, attackId: 2,
    attacker: actor("account.me", "Me"), weapon: { itemId: "Item_Weapon_Grenade_C" } },
  { _T: "LogPlayerUseThrowable", elapsedTime: 50, attackId: 3,
    attacker: actor("account.me", "Me"), weapon: { itemId: "Item_Weapon_SmokeBomb_C" } },
  // Somebody else's frag must not land in my counts.
  { _T: "LogPlayerUseThrowable", elapsedTime: 60, attackId: 4,
    attacker: actor("account.foe", "Foe", 500000, 500000), weapon: { itemId: "Item_Weapon_Grenade_C" } },
  { _T: "LogPlayerTakeDamage", elapsedTime: 61, attackId: 4, damage: 90,
    attacker: actor("account.foe", "Foe"), victim: actor("account.me", "Me"),
    damageTypeCategory: "Damage_Explosion_Grenade", damageCauserName: "ProjGrenade_C" },
];

test("the analysis payload carries the focal player's own throw counts", () => {
  // The Damage tab renders this block, and it waits on THIS payload -- the
  // replay payload is heavier and loads separately, so reading throws from
  // there would make the block appear late.
  const result = analyseTelemetry(telemetry, { accountId: "account.me" });

  assert.equal(result.throws.totalThrown, 3, "the enemy frag must not be counted");
  assert.equal(result.throws.totalDamage, 55, "only my own frag's damage");
  assert.deepEqual(
    result.throws.used.map((u) => [u.name, u.count, u.damaging, u.damage]),
    [["Frag Grenade", 2, true, 55], ["Smoke Bomb", 1, false, 0]]
  );
});

test("grenade damage never exceeds the dealt total it is quoted against", () => {
  // The panel prints "of your N damage, grenades dealt M". parseDamage keeps
  // Damage_Explosion, so M is inside N by construction -- and if the attackId
  // join ever picked up another player's damage, this is what would catch it.
  const result = analyseTelemetry(telemetry, { accountId: "account.me" });

  assert.ok(
    result.throws.totalDamage <= result.damage.dealt.total,
    `grenades ${result.throws.totalDamage} > dealt ${result.damage.dealt.total}`
  );
});
