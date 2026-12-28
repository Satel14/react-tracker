// Recalled players die more than once. Deaths are in the log; the return is the
// first sign of life after one.
//
// A body reports its position for about a minute too, standing still with no
// health left (539 such samples in one real match). So a position counts only
// with health, away from the body, and well after the death: the two clocks may
// disagree by a second or two.
const SETTLE_SECONDS = 10;
const BODY_METRES = 20;

const hasHealth = (health) => !(Number(health) <= 0);

// Events that show a player back in the match when no position does.
const isReturn = (ev) =>
  ev._T === "LogPlayerRedeploy" ||
  (hasHealth(ev.character?.health) &&
    (ev._T === "LogParachuteLanding" ||
      (ev._T === "LogVehicleLeave" && /^RedeployAircraft/i.test(ev.vehicle?.vehicleId || ""))));

const isBack = (sign, death) =>
  sign.t >= death.t + SETTLE_SECONDS &&
  !(sign.sampled && death.x !== null && Math.hypot(sign.x - death.x, sign.y - death.y) < BODY_METRES);

// deaths: [{ t, x, y }]; signs: [{ t, x, y, sampled }], positions with health
// (sampled) and returns; both in seconds and in any order. Gives the `absences`
// from a death to the return, and the `death` nobody came back from. A second
// report while a player is out changes nothing.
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
