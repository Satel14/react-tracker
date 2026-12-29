const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readKill } = require("./killEvent");

const killer = { accountId: "account.k", name: "K" };
const victim = { accountId: "account.v", name: "V" };
const gun = (distance) => ({ damageCauserName: "WeapAUG_C", damageTypeCategory: "Damage_Gun", damageReason: "HeadShot", distance });

test("reads the weapon, the kind of damage, the place it hit and the range in metres", () => {
  assert.deepEqual(readKill({ killer, victim, killerDamageInfo: gun(8712) }), {
    killer, victim, causer: "WeapAUG_C", damageType: "Damage_Gun", reason: "HeadShot", distance: 87,
  });
});

test("takes the first block that names a cause, the knock before the finish", () => {
  const blank = { damageCauserName: "None", damageReason: "None", distance: -1 };
  const finish = { damageCauserName: "UltAIPawn_Base_Male_C", damageTypeCategory: "Damage_Groggy", distance: 0 };
  const kill = readKill({ killer, victim, killerDamageInfo: blank, dBNODamageInfo: gun(1500), finishDamageInfo: finish });
  assert.equal(kill.causer, "WeapAUG_C");
  assert.equal(kill.distance, 15);
});

test("a range nobody measured is unknown, not zero", () => {
  for (const distance of [-1, undefined, null, "far", NaN]) {
    assert.equal(readKill({ killer, victim, killerDamageInfo: gun(distance) }).distance, null, String(distance));
  }
  assert.equal(readKill({ killer, victim, killerDamageInfo: gun(0) }).distance, 0, "point-blank is a real reading");
});

test("a death nobody caused has no range either", () => {
  const zone = { damageCauserName: "BlueZone", damageTypeCategory: "Damage_BlueZone", distance: 0 };
  assert.equal(readKill({ killer: null, victim, killerDamageInfo: zone }).distance, null);
});

test("whoever finished or knocked stands in for a missing killer", () => {
  const other = { accountId: "account.o", name: "O" };
  assert.equal(readKill({ killer: null, finisher: other, victim }).killer, other);
  assert.equal(readKill({ dBNOMaker: other, victim }).killer, other);
  assert.equal(readKill({ victim }).killer, null);
});

test("an older event names its cause on the event itself", () => {
  assert.equal(readKill({ killer, victim, damageCauserName: "WeapAUG_C" }).causer, "WeapAUG_C");
  assert.equal(readKill({ killer, victim, damageCauserName: "None" }).causer, null);
  assert.deepEqual(readKill({}), { killer: null, victim: null, causer: null, damageType: null, reason: null, distance: null });
});
