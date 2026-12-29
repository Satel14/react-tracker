// A body goes on reporting its position for a minute, without health (539 such
// samples in one real match). So a position is a return only with health, away from
// the body and well after the death, as the two clocks differ by a second or two.
const SETTLE_SECONDS = 10;
const BODY_METRES = 20;

const hasHealth = (health) => !(Number(health) <= 0);

// Events that show a player back in the match when no position does.
const isReturn = (ev) =>
  ev._T === "LogPlayerRedeploy" ||
  (hasHealth(ev.character?.health) &&
    (ev._T === "LogParachuteLanding" ||
      (ev._T === "LogVehicleLeave" && /^(RedeployAircraft|TransportAircraft_Tiger)/i.test(ev.vehicle?.vehicleId || ""))));

const isBack = (sign, death) =>
  sign.t >= death.t + SETTLE_SECONDS &&
  !(sign.sampled && death.x !== null && Math.hypot(sign.x - death.x, sign.y - death.y) < BODY_METRES);

// deaths: [{ t, x, y }]; signs: [{ t, x, y, sampled }], positions with health
// (sampled) and returns; in seconds. Gives the `absences` from a death to a return,
// and the `death` nobody came back from. A second report in between changes nothing.
function followLives(deaths, signs) {
  const absences = [];
  let death = null;
  if (!deaths.length) return { absences, death };

  const moments = [...deaths.map((d) => ({ ...d, died: true })), ...signs].sort((a, b) => a.t - b.t);
  for (const moment of moments) {
    if (moment.died) death = death || moment;
    else if (death && isBack(moment, death)) {
      absences.push({ death, back: moment });
      death = null;
    }
  }
  return { absences, death };
}

module.exports = { hasHealth, isReturn, followLives };
