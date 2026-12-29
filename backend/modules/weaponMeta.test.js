const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { resolve } = require("node:path");
const {
  WEAPON_CATEGORY,
  readableWeaponName,
  weaponCategory,
  weaponImageKey,
  telemetryWeaponName,
  telemetryWeaponCategory,
  canonicalWeaponKey,
} = require("./weaponMeta");

test("readableWeaponName maps Item_Weapon_* ids and falls back", () => {
  assert.equal(readableWeaponName("Item_Weapon_AK47_C"), "AKM");
  assert.equal(readableWeaponName("Item_Weapon_Unknown9000_C"), "Unknown9000");
  assert.equal(readableWeaponName(null), "Unknown");
});

test("readableWeaponName maps FNFal (the real SLR id) to the in-game name", () => {
  assert.equal(readableWeaponName("Item_Weapon_FNFal_C"), "SLR");
  assert.equal(telemetryWeaponName("WeapFNFal_C"), "SLR");
});

test("telemetryWeaponName bridges Weap*_C telemetry names to labels", () => {
  assert.equal(telemetryWeaponName("WeapAK47_C"), "AKM");
  assert.equal(telemetryWeaponName("WeapHK416_C"), "M416");
  assert.equal(telemetryWeaponName("WeapKar98k_C"), "Kar98k");
  assert.equal(telemetryWeaponName("WeapSCAR-L_C"), "Scar-L");
});

test("telemetryWeaponName prettifies non-weapon causers", () => {
  assert.equal(telemetryWeaponName("Buff_DamageBluezone_C"), "Damage Bluezone");
  // An absent name and the engine's word for an absent name are different
  // answers: a caller that never had a causer still gets "Unknown", where
  // "None" arrives instead of a real one and must read as nothing.
  assert.equal(telemetryWeaponName(null), "Unknown");
  assert.equal(telemetryWeaponName("None"), null);
});

test("telemetryWeaponCategory resolves category via the bridge", () => {
  assert.equal(telemetryWeaponCategory("WeapAK47_C"), "ar");
  assert.equal(weaponCategory("Item_Weapon_Kar98k_C"), "sr");
});

test("telemetry names and categories fold case-mismatched and aliased causers", () => {
  assert.equal(telemetryWeaponName("WeapFamasG2_C"), "Famas");
  assert.equal(telemetryWeaponCategory("WeapFamasG2_C"), "ar");
  assert.equal(telemetryWeaponName("WeapPanzerFaust100M1_C"), "PanzerFaust");
  assert.equal(telemetryWeaponName("PanzerFaust100M_Projectile_C"), "PanzerFaust");
});

test("canonicalWeaponKey returns a string for inherited object keys", () => {
  assert.equal(canonicalWeaponKey("constructor"), "constructor");
  assert.equal(canonicalWeaponKey("__proto__"), "__proto__");
});

// The kill feed named one shotgun and the replay drew another: weaponIcon.js
// resolves Item_Weapon_Saiga12_C to the "s12k" sprite, and every row in that
// table was checked against the CDN. The Origin-12 has its own id
// (Item_Weapon_OriginS12_C), so "O12" here was never a second name for this gun.
test("the Saiga12 id is the S12K, the name the replay already draws for it", () => {
  assert.equal(readableWeaponName("Item_Weapon_Saiga12_C"), "S12K");
  assert.equal(readableWeaponName("Item_Weapon_OriginS12_C"), "Origin S12");
});

// pubg/api-assets, dictionaries/telemetry/damageCauserName.json: asset name -> the name PUBG gives it.
const officialCausers = require("../test/fixtures/damageCauserName.json");

test("every cause of death PUBG publishes has a name", () => {
  // A pawn says nothing without the kind of damage, and "None" is an empty name.
  const saysNothing = /^(None|(Ult)?AIPawn_.*|Player(Male|Female)_A_C)$/;
  const nameless = Object.keys(officialCausers)
    .filter((id) => !saysNothing.test(id) && telemetryWeaponName(id) === null);
  assert.deepEqual(nameless, []);
});

test("the names are the ones players know, without asset leftovers", () => {
  const cases = {
    Dacia_A_03_v2_Esports_C: "Dacia",
    Dacia_A_04_v2_C: "Dacia",
    BP_PickupTruck_A_01_C: "Pickup Truck",
    BP_M_Rony_A_02_C: "Rony",
    BP_Motorbike_04_SideCar_Desert_C: "Motorcycle",
    BP_Mirado_Open_03_C: "Mirado",
    Uaz_C_01_C: "UAZ",
    Buggy_A_02_C: "Buggy",
    BP_Niva_05_C: "Zima",
    BP_TukTukTuk_A_01_C: "Tukshai",
    Boat_PG117_C: "PG-117",
    BattleRoyaleModeController_Tiger_C: "Blue Zone",
    Buff_DecreaseBreathInApnea_C: "Drowning",
    BP_FireEffectController_JerryCan_C: "Jerrycan Fire",
    BP_JerryCanFireDebuff_C: "Jerrycan Fire",
    SandStormBuff_BP_C: "Sandstorm",
    BP_TslGasPump_C: "Gas Pump",
    BP_Spiketrap_C: "Spike Trap",
    WeapPanProjectile_C: "Pan",
    WeapCowbar_C: "Crowbar",
    WeapDuncansHK416_C: "M416",
  };
  for (const [id, name] of Object.entries(cases)) assert.equal(telemetryWeaponName(id), name, id);

  const leftovers = Object.keys(officialCausers)
    .filter((id) => !id.startsWith("Weap") && /_|\b\d\d\b|\b[A-C]\b|v2|\bBP\b/i.test(telemetryWeaponName(id) || ""));
  assert.deepEqual(leftovers, []);
});

test("a weapon is looked up before the zone it is named after", () => {
  assert.equal(telemetryWeaponName("Bluezonebomb_EffectActor_C"), "Blue Zone Grenade");
  assert.equal(telemetryWeaponName("BlueZone"), "Blue Zone");
});

test("sidearms go by the names in the game, not by their asset names", () => {
  for (const [item, causer, name] of [
    ["Item_Weapon_M9_C", "WeapM9_C", "P92"],
    ["Item_Weapon_G18_C", "WeapG18_C", "P18C"],
    ["Item_Weapon_Rhino_C", "WeapRhino_C", "R45"],
    ["Item_Weapon_vz61Skorpion_C", "Weapvz61Skorpion_C", "Skorpion"],
  ]) {
    assert.equal(readableWeaponName(item), name);
    assert.equal(telemetryWeaponName(causer), name);
    assert.equal(weaponCategory(item), "pistol", item);
  }
  assert.equal(readableWeaponName("Item_Weapon_Sawnoff_C"), "Sawed-off");
  assert.equal(weaponCategory("Item_Weapon_Sawnoff_C"), "shotgun");
});

test("the repeating crossbow and the cover flare have names", () => {
  assert.equal(telemetryWeaponName("WeapRevo7_C"), "Repeating Crossbow");
  assert.equal(weaponCategory("Item_Weapon_Revo7_C"), "special");
  assert.equal(telemetryWeaponName("Item_Weapon_CoverStructDropHandFlare_C"), "Emergency Cover Flare");
});

test("a body as the cause is told apart by the kind of damage", () => {
  assert.equal(telemetryWeaponName("PlayerMale_A_C", "Damage_Punch"), "Fists");
  assert.equal(telemetryWeaponName("PlayerMale_A_C", "Damage_Instant_Fall"), "Falling");
  assert.equal(telemetryWeaponName("UltAIPawn_Base_Male_C", "Damage_Punch"), "Fists");
  assert.equal(telemetryWeaponName("UltAIPawn_Base_Male_C", "Damage_Drown"), "Drowning");
  assert.equal(telemetryWeaponName("PlayerFemale_A_C", "Damage_Groggy"), null, "bleeding out is not a weapon");
  assert.equal(telemetryWeaponName("AIPawn_Base_Male_C"), null);
});

// Shots are counted under the item id and hits under the causer name.
// The Weapons tab leaves an empty space where a picture is missing.
test("every weapon has a picture, unless PUBG has published none", () => {
  const dir = resolve(__dirname, "../../frontend/public/images/weapons");
  const missing = Object.keys(WEAPON_CATEGORY).filter((raw) => !existsSync(resolve(dir, `${weaponImageKey(raw)}.webp`)));
  // The M79 fires smoke only, so nobody has numbers with it.
  assert.deepEqual(missing.sort(), ["Item_Weapon_M79_C", "Item_Weapon_RPD_C", "Item_Weapon_Revo7_C"]);
});

test("both names of one weapon lead to the same key", () => {
  for (const [item, ...causers] of [
    ["Item_Weapon_Crossbow_C", "WeapCrossbow_1_C"],
    ["Item_Weapon_Win1894_C", "WeapWin94_C"],
    ["Item_Weapon_Mosin_C", "WeapMosinNagant_C"],
    ["Item_Weapon_StickyGrenade_C", "ProjStickyGrenade_C"],
    ["Item_Weapon_Mortar_C", "Mortar_Projectile_C"],
    ["Item_Weapon_Molotov_C", "ProjMolotov_C", "ProjMolotov_DamageField_Direct_C", "BP_MolotovFireDebuff_C"],
    ["Item_Weapon_Pan_C", "WeapPan_C", "WeapPanProjectile_C"],
    ["Item_Weapon_Cowbar_C", "WeapCowbar_C", "WeapCowbarProjectile_C"],
    ["Item_Weapon_Duncans_M416_C", "WeapDuncansHK416_C", "WeapHK416_C"],
  ]) {
    for (const causer of causers) assert.equal(canonicalWeaponKey(causer), canonicalWeaponKey(item), causer);
  }
});
