const WEAPON_LABELS = {
  Item_Weapon_ACE32_C: "ACE32",
  Item_Weapon_AK47_C: "AKM",
  Item_Weapon_AUG_C: "AUG",
  Item_Weapon_AWM_C: "AWM",
  Item_Weapon_Berreta686_C: "S686",
  Item_Weapon_BerylM762_C: "Beryl M762",
  Item_Weapon_BizonPP19_C: "PP-19 Bizon",
  Item_Weapon_BluezoneGrenade_C: "Blue Zone Grenade",
  Item_Weapon_C4_C: "C4",
  Item_Weapon_CoverStructDropHandFlare_C: "Emergency Cover Flare",
  Item_Weapon_Cowbar_C: "Crowbar",
  Item_Weapon_Crossbow_C: "Crossbow",
  Item_Weapon_Crossbow_1_C: "Crossbow",
  Item_Weapon_DesertEagle_C: "Desert Eagle",
  Item_Weapon_DP12_C: "DBS",
  Item_Weapon_DP28_C: "DP-28",
  Item_Weapon_Dragunov_C: "Dragunov",
  Item_Weapon_FAMASG2_C: "Famas",
  Item_Weapon_FNFal_C: "SLR",
  Item_Weapon_G18_C: "P18C",
  Item_Weapon_G36C_C: "G36C",
  Item_Weapon_Grenade_C: "Frag Grenade",
  Item_Weapon_Groza_C: "Groza",
  Item_Weapon_HK416_C: "M416",
  Item_Weapon_JS9_C: "JS9",
  Item_Weapon_K2_C: "K2",
  Item_Weapon_Kar98k_C: "Kar98k",
  Item_Weapon_L6_C: "Lynx AMR",
  Item_Weapon_M16A4_C: "M16A4",
  Item_Weapon_M1911_C: "M1911",
  Item_Weapon_M249_C: "M249",
  Item_Weapon_M24_C: "M24",
  Item_Weapon_M9_C: "P92",
  Item_Weapon_MG3_C: "MG3",
  Item_Weapon_RPD_C: "RPD",
  Item_Weapon_Mini14_C: "Mini-14",
  Item_Weapon_Mk12_C: "Mk12",
  Item_Weapon_Mk14_C: "Mk14 EBR",
  Item_Weapon_Mk47Mutant_C: "Mk47 Mutant",
  Item_Weapon_Molotov_C: "Molotov",
  Item_Weapon_M79_C: "M79",
  Item_Weapon_Mortar_C: "Mortar",
  Item_Weapon_MP5K_C: "MP5K",
  Item_Weapon_MP9_C: "MP9",
  Item_Weapon_Mosin_C: "Mosin",
  Item_Weapon_NagantM1895_C: "R1895",
  Item_Weapon_OriginS12_C: "Origin S12",
  Item_Weapon_P90_C: "P90",
  Item_Weapon_PanzerFaust100M_C: "PanzerFaust",
  Item_Weapon_QBU88_C: "QBU",
  Item_Weapon_QBZ95_C: "QBZ",
  Item_Weapon_Revo7_C: "Repeating Crossbow",
  Item_Weapon_Rhino_C: "R45",
  "Item_Weapon_SCAR-L_C": "Scar-L",
  Item_Weapon_SKS_C: "SKS",
  Item_Weapon_Saiga12_C: "S12K",
  Item_Weapon_Sawnoff_C: "Sawed-off",
  Item_Weapon_StickyGrenade_C: "Sticky Bomb",
  Item_Weapon_TacticalRifle_C: "Mk14 EBR",
  Item_Weapon_Thompson_C: "Tommy Gun",
  Item_Weapon_UMP_C: "UMP45",
  Item_Weapon_UMP9_C: "UMP45",
  Item_Weapon_UZI_C: "Micro Uzi",
  Item_Weapon_VSS_C: "VSS",
  Item_Weapon_Vector_C: "Vector",
  Item_Weapon_Win1894_C: "Win94",
  Item_Weapon_Win94_C: "Win94",
  Item_Weapon_Winchester_C: "S1897",
  Item_Weapon_vz61Skorpion_C: "Skorpion",
};

const WEAPON_CATEGORY = {
  Item_Weapon_ACE32_C: "ar",
  Item_Weapon_AK47_C: "ar",
  Item_Weapon_AUG_C: "ar",
  Item_Weapon_BerylM762_C: "ar",
  Item_Weapon_FAMASG2_C: "ar",
  Item_Weapon_G36C_C: "ar",
  Item_Weapon_Groza_C: "ar",
  Item_Weapon_HK416_C: "ar",
  Item_Weapon_K2_C: "ar",
  Item_Weapon_M16A4_C: "ar",
  Item_Weapon_Mk47Mutant_C: "ar",
  Item_Weapon_QBZ95_C: "ar",
  "Item_Weapon_SCAR-L_C": "ar",

  Item_Weapon_Dragunov_C: "dmr",
  Item_Weapon_FNFal_C: "dmr",
  Item_Weapon_Mini14_C: "dmr",
  Item_Weapon_Mk12_C: "dmr",
  Item_Weapon_Mk14_C: "dmr",
  Item_Weapon_QBU88_C: "dmr",
  Item_Weapon_SKS_C: "dmr",
  Item_Weapon_TacticalRifle_C: "dmr",
  Item_Weapon_VSS_C: "dmr",

  Item_Weapon_AWM_C: "sr",
  Item_Weapon_Kar98k_C: "sr",
  Item_Weapon_L6_C: "sr",
  Item_Weapon_M24_C: "sr",
  Item_Weapon_Mosin_C: "sr",
  Item_Weapon_Win1894_C: "sr",
  Item_Weapon_Win94_C: "sr",

  Item_Weapon_BizonPP19_C: "smg",
  Item_Weapon_JS9_C: "smg",
  Item_Weapon_MP5K_C: "smg",
  Item_Weapon_MP9_C: "smg",
  Item_Weapon_P90_C: "smg",
  Item_Weapon_Thompson_C: "smg",
  Item_Weapon_UMP_C: "smg",
  Item_Weapon_UMP9_C: "smg",
  Item_Weapon_UZI_C: "smg",
  Item_Weapon_Vector_C: "smg",

  Item_Weapon_DP28_C: "lmg",
  Item_Weapon_M249_C: "lmg",
  Item_Weapon_MG3_C: "lmg",
  Item_Weapon_RPD_C: "lmg",

  Item_Weapon_Berreta686_C: "shotgun",
  Item_Weapon_DP12_C: "shotgun",
  Item_Weapon_OriginS12_C: "shotgun",
  Item_Weapon_Saiga12_C: "shotgun",
  Item_Weapon_Sawnoff_C: "shotgun",
  Item_Weapon_Winchester_C: "shotgun",

  Item_Weapon_DesertEagle_C: "pistol",
  Item_Weapon_G18_C: "pistol",
  Item_Weapon_M1911_C: "pistol",
  Item_Weapon_M9_C: "pistol",
  Item_Weapon_NagantM1895_C: "pistol",
  Item_Weapon_Rhino_C: "pistol",
  Item_Weapon_vz61Skorpion_C: "pistol",

  Item_Weapon_Crossbow_C: "special",
  Item_Weapon_Crossbow_1_C: "special",
  Item_Weapon_Revo7_C: "special",
  Item_Weapon_PanzerFaust100M_C: "special",
  Item_Weapon_Mortar_C: "special",
  Item_Weapon_M79_C: "special",
  Item_Weapon_C4_C: "special",

  Item_Weapon_Grenade_C: "throwable",
  Item_Weapon_Molotov_C: "throwable",
  Item_Weapon_BluezoneGrenade_C: "throwable",
  Item_Weapon_StickyGrenade_C: "throwable",
};

const WEAPON_IMAGE_ALIAS = {
  Item_Weapon_UMP9_C: "Item_Weapon_UMP_C",
  Item_Weapon_Win94_C: "Item_Weapon_Win1894_C",
  Item_Weapon_Crossbow_1_C: "Item_Weapon_Crossbow_C",
  Item_Weapon_TacticalRifle_C: "Item_Weapon_Mk14_C",
};

// Shots carry the item id and hits the causer name. These are the pairs that no
// case or prefix rule folds together.
const WEAPON_KEY_ALIASES = new Map([
  ["weappanzerfaust100m1_c", "Item_Weapon_PanzerFaust100M_C"],
  ["panzerfaust100m_projectile_c", "Item_Weapon_PanzerFaust100M_C"],
  ["projgrenade_c", "Item_Weapon_Grenade_C"],
  ["projc4_c", "Item_Weapon_C4_C"],
  ["bluezonebomb_effectactor_c", "Item_Weapon_BluezoneGrenade_C"],
  ["bp_fireeffectcontroller_c", "Item_Weapon_Molotov_C"],
  ["bp_molotovfiredebuff_c", "Item_Weapon_Molotov_C"],
  ["projmolotov_c", "Item_Weapon_Molotov_C"],
  ["projmolotov_damagefield_c", "Item_Weapon_Molotov_C"],
  ["projmolotov_damagefield_direct_c", "Item_Weapon_Molotov_C"],
  ["projstickygrenade_c", "Item_Weapon_StickyGrenade_C"],
  ["mortar_projectile_c", "Item_Weapon_Mortar_C"],
  ["weapcrossbow_1_c", "Item_Weapon_Crossbow_C"],
  ["item_weapon_crossbow_1_c", "Item_Weapon_Crossbow_C"],
  ["weapwin94_c", "Item_Weapon_Win1894_C"],
  ["item_weapon_win94_c", "Item_Weapon_Win1894_C"],
  ["weapmosinnagant_c", "Item_Weapon_Mosin_C"],
  ["weappanprojectile_c", "Item_Weapon_Pan_C"],
  ["weapmacheteprojectile_c", "Item_Weapon_Machete_C"],
  ["weapsickleprojectile_c", "Item_Weapon_Sickle_C"],
  ["weapcowbarprojectile_c", "Item_Weapon_Cowbar_C"],
  ["weapduncanshk416_c", "Item_Weapon_HK416_C"],
  ["item_weapon_duncans_m416_c", "Item_Weapon_HK416_C"],
  ["weapjulieskar98k_c", "Item_Weapon_Kar98k_C"],
  ["weaplunchmeatsak47_c", "Item_Weapon_AK47_C"],
  ["weapmadsqbu88_c", "Item_Weapon_QBU88_C"],
  ["item_weapon_mads_qbu88_c", "Item_Weapon_QBU88_C"],
]);

const WEAPON_KEY_BY_LOWER = new Map(Object.keys(WEAPON_LABELS).map((key) => [key.toLowerCase(), key]));

function readableWeaponName(rawName) {
  if (!rawName) return "Unknown";
  if (WEAPON_LABELS[rawName]) return WEAPON_LABELS[rawName];
  return rawName
    .replace(/^Item_Weapon_/i, "")
    .replace(/_C$/i, "")
    .replace(/_/g, " ");
}

function weaponImageKey(rawName) {
  if (!rawName) return null;
  return WEAPON_IMAGE_ALIAS[rawName] || rawName;
}

function weaponCategory(rawName) {
  return WEAPON_CATEGORY[rawName] || "other";
}

// Telemetry damageCauserName looks like "WeapAK47_C"; the mastery maps use
// "Item_Weapon_AK47_C". Bridge one to the other.
function telemetryToItemKey(name) {
  if (typeof name !== "string" || !name.startsWith("Weap")) return null;
  const core = name.replace(/^Weap/, "").replace(/_C$/, "");
  return `Item_Weapon_${core}_C`;
}

function prettifyCauser(name) {
  if (typeof name !== "string" || !name) return "Unknown";
  return name
    .replace(/^Item_Weapon_/i, "")
    .replace(/^Weap/i, "")
    .replace(/^Buff_/i, "")
    .replace(/^Proj_?/i, "")
    .replace(/^BP_/i, "")
    .replace(/_C$/i, "")
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim() || "Unknown";
}

// Things that kill without being weapons, by the start of their asset name: the
// variants differ only in the tail. Names follow PUBG's own dictionary
// (test/fixtures/damageCauserName.json) without its notes in brackets.
const CAUSER_LABELS = [
  [/^RedZone/i, "Red Zone"],
  [/^BlueZone/i, "Blue Zone"],
  // The zone's other names: the game mode object itself. All 355 appearances in
  // a 25,565-event sample carry damageTypeCategory Damage_BlueZone.
  [/^TslGameMode|^(BattleRoyale|Racing)ModeCont/i, "Blue Zone"],
  [/^BlackZone/i, "Black Zone"],
  [/^SandStorm/i, "Sandstorm"],
  [/^Drown|^Buff_DecreaseBreath/i, "Drowning"],
  [/^BP_FireEffectController_JerryCan|^BP_JerryCan|^JerrycanFire/i, "Jerrycan Fire"],
  [/^Jerrycan/i, "Jerrycan"],
  [/^BP_IncendiaryDebuff|^ProjIncendiary/i, "Fire"],
  [/^Lava|^TslPainCausingVolume/i, "Lava"],
  [/^BP_Bear/i, "Bear"],
  [/^BP_DronePackage/i, "Drone"],
  [/^BP_FakeLootProj/i, "Loot Truck"],
  [/^BP_Spiketrap/i, "Spike Trap"],
  [/^BP_TslGasPump/i, "Gas Pump"],
  [/^RacingDestructiblePropaneTank/i, "Propane Tank"],
  [/^Carepackage/i, "Care Package"],
  [/^DroppedItemGroup|^TslDestructibleSurface/i, "Debris"],
  [/^WeapTurret_KillTruck/i, "Kill Truck Turret"],
];

const VEHICLE_LABELS = [
  [/^AirBoat/i, "Airboat"],
  [/^AquaRail/i, "Aquarail"],
  [/^BP_ATV/i, "Quad"],
  [/^BP_Bicycle/i, "Mountain Bike"],
  [/^BP_Blanc/i, "Coupe SUV"],
  [/^BP_BRDM/i, "BRDM-2"],
  [/^BP_CoupeRB/i, "Coupe RB"],
  [/^BP_Dirtbike/i, "Dirt Bike"],
  [/^BP_DO_\w*Train/i, "Train"],
  [/^BP_Eragel_CargoShip/i, "Ferry"],
  [/^BP_Food_Truck/i, "Food Truck"],
  [/^BP_Helicopter/i, "Pillar Helicopter"],
  [/^BP_KillTruck/i, "Kill Truck"],
  [/^BP_LootTruck/i, "Loot Truck"],
  [/^BP_M_Rony/i, "Rony"],
  [/^BP_McLarenGT/i, "McLaren GT"],
  [/^BP_Mirado/i, "Mirado"],
  [/^BP_Motorbike/i, "Motorcycle"],
  [/^BP_Motorglider/i, "Motor Glider"],
  [/^BP_Niva/i, "Zima"],
  [/^BP_PicoBus/i, "Pico Bus"],
  [/^BP_PickupTruck/i, "Pickup Truck"],
  [/^BP_Pillar_Car/i, "Pillar Security Car"],
  [/^BP_PonyCoupe/i, "Pony Coupe"],
  [/^BP_Porter/i, "Porter"],
  [/^BP_Scooter/i, "Scooter"],
  [/^BP_Snowbike/i, "Snowbike"],
  [/^BP_Snowmobile/i, "Snowmobile"],
  [/^BP_TukTukTuk/i, "Tukshai"],
  [/^BP_Van_/i, "Van"],
  [/^(Boat_)?PG117/i, "PG-117"],
  [/^Buggy_/i, "Buggy"],
  [/^Dacia_/i, "Dacia"],
  [/^EmergencyAircraft/i, "Emergency Aircraft"],
  [/^Uaz_/i, "UAZ"],
];

const labelIn = (table, name) => table.find(([pattern]) => pattern.test(name))?.[1] ?? null;

// A character as the cause: the same class stands behind a punch, a fall and a
// drowning, so the kind of damage decides and the class is only the fallback.
const PAWN = /^(Player|UltAIPawn_Base_|AIPawn_Base_)(Male|Female)/i;
const PAWN_DAMAGE = {
  Damage_Punch: "Fists",
  Damage_Melee: "Fists",
  Damage_Instant_Fall: "Falling",
  Damage_Fall: "Falling",
  Damage_Drown: "Drowning",
};

function pawnLabel(name, damageType) {
  if (damageType) return PAWN_DAMAGE[damageType] || null;
  if (/^Player/i.test(name)) return "Fists";
  return /^UltAIPawn/i.test(name) ? "Falling" : null;
}

// UE4 serialises an unset name as the literal string "None", which is truthy
// and so beat every real block in the kill chain that took the first non-empty
// causer it found.
const EMPTY_CAUSER = /^none$/i;
// Longest a real name runs after prettifying: "Frag Grenade", "Coupe RB". An
// internal object runs to four words or more, and is better left out than shown.
const MAX_NAME_WORDS = 3;

function telemetryWeaponName(name, damageType = null) {
  // An absent name and the engine's word for an absent name are different
  // answers on purpose: callers that never had a causer have always been given
  // "Unknown", while "None" arrives INSTEAD of a real causer and must read as
  // nothing so the feed leaves the weapon out altogether.
  if (!name) return "Unknown";
  if (typeof name === "string" && EMPTY_CAUSER.test(name.trim())) return null;
  // Weapons first: the Blue Zone Grenade starts like the zone it is named after.
  const key = canonicalWeaponKey(name);
  if (key && WEAPON_LABELS[key]) return WEAPON_LABELS[key];
  if (PAWN.test(name)) return pawnLabel(name, damageType);
  const plain = labelIn(CAUSER_LABELS, name) || labelIn(VEHICLE_LABELS, name);
  if (plain) return plain;
  const pretty = prettifyCauser(key ?? name);
  return pretty.split(" ").length > MAX_NAME_WORDS ? null : pretty;
}

function telemetryWeaponCategory(name) {
  const key = canonicalWeaponKey(name);
  return key ? weaponCategory(key) : "other";
}

// itemId and damageCauserName can name the same gun with different case (FAMASG2 vs FamasG2); fold both to WEAPON_LABELS' casing so they join.
function canonicalWeaponKey(rawName) {
  if (typeof rawName !== "string" || !rawName) return null;
  const aliased = WEAPON_KEY_ALIASES.get(rawName.toLowerCase());
  if (aliased) return aliased;
  const itemKey = rawName.startsWith("Weap") ? telemetryToItemKey(rawName) || rawName : rawName;
  return WEAPON_KEY_BY_LOWER.get(itemKey.toLowerCase()) || itemKey;
}

const isPawn = (name) => PAWN.test(name);
const isVehicleCauser = (name) => labelIn(VEHICLE_LABELS, name) !== null;
const isBlueZone = (name) => labelIn(CAUSER_LABELS, name) === "Blue Zone";

module.exports = {
  WEAPON_LABELS,
  WEAPON_CATEGORY,
  WEAPON_IMAGE_ALIAS,
  readableWeaponName,
  weaponImageKey,
  weaponCategory,
  telemetryToItemKey,
  telemetryWeaponName,
  telemetryWeaponCategory,
  canonicalWeaponKey,
  isPawn,
  isVehicleCauser,
  isBlueZone,
};
