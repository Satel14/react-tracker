// Stands in for PUBG: knows one player, "Known", who has no matches.
const SEASON = "division.bro.official.pc-2018-44";
const MODE = { kills: 10, wins: 1, losses: 9, roundsPlayed: 10, damageDealt: 2000 };

const player = { id: `account.${"e".repeat(32)}`, attributes: { name: "Known" }, relationships: { matches: { data: [] } } };

module.exports.answerPubg = (url) => {
  const { pathname, searchParams } = new URL(url);
  const name = searchParams.get("filter[playerNames]");
  if (name && name !== "Known") return new Response("{}", { status: 404 });
  if (name) return Response.json({ data: [player] });
  if (pathname.endsWith("/seasons")) return Response.json({ data: [{ id: SEASON, attributes: { isCurrentSeason: true } }] });
  return Response.json({ data: { attributes: { gameModeStats: { squad: MODE }, rankedGameModeStats: {} } } });
};
