// "None" is how the engine writes an unset name.
const namesCause = (info) => Boolean(info?.damageCauserName) && !/^none$/i.test(info.damageCauserName);

// Centimetres in the telemetry; -1 stands for a range that was not measured.
function metres(raw) {
  const cm = raw === null || raw === undefined ? NaN : Number(raw);
  return Number.isFinite(cm) && cm >= 0 ? Math.round(cm / 100) : null;
}

// What a LogPlayerKillV2 says, read one way for the replay, the kill feed and
// the heatmap. A bleed-out ships a present but blank killerDamageInfo, so the
// first block that names a cause counts, and the knock goes before the finish:
// there the finish names the body that stopped bleeding.
function readKill(ev) {
  const killer = ev.killer || ev.finisher || ev.dBNOMaker || null;
  const info = [ev.killerDamageInfo, ev.dBNODamageInfo, ev.finishDamageInfo].find(namesCause) || {};
  const distance = metres(info.distance);
  return {
    killer,
    victim: ev.victim || null,
    causer: info.damageCauserName || (namesCause(ev) ? ev.damageCauserName : null),
    damageType: info.damageTypeCategory || null,
    reason: info.damageReason || null,
    // The zone and a fall report 0 from nobody.
    distance: killer || distance ? distance : null,
  };
}

module.exports = { readKill };
