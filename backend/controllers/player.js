const { validationResult, body, query, param } = require("express-validator");
const MESSAGE = require("../constant/responseMessage")
const ANY_CONFIG = require("../constant/anyConfig")
const { parsePlayerRank, getPlayerExtras, resolvePlayerBatch } = require("../modules/getPlayerRank")
const { getLiveSnapshot } = require("../modules/getLiveSnapshot")
const { getPlayerReports } = require("../modules/getPlayerReports")
const { addRecentSearch, getRecentSearches } = require("../modules/recentSearches")
const { getPlayerSteamNameByUrl, isAllowedSteamUrl } = require("../modules/getPlayerSteamNameByUrl")
const { isAccountIdentifier } = require("../modules/playerIdentity");
const { warmHeatmapMatches, shardForMatch } = require("../modules/getMatchHeatmap");
const { getMatchReplay } = require("../modules/getMatchReplay");
const { getMatchAnalysis } = require("../modules/getMatchAnalysis");
const { getMatchScoreboard } = require("../modules/matchRecord");
const { logMatchFailure } = require("../modules/matchLog");
const { clientKey } = require("../modules/clientKey");
const { getMapMeta } = require("../modules/mapMeta");
const { aggregateKey, getAggregate } = require("../modules/heatmapAggregate");
const { getPlayerCard } = require("../modules/getPlayerCard");
const { ALLOWED_SHARDS } = require("../modules/pubgUrlSafety");
const { locatePlayer } = require("../modules/locatePlayer");
const { checkPcLauncher } = require("../modules/pcLauncher");
const { sendFailure } = require("../modules/failure");

module.exports.getPlayerData = async (req, res) => {
  try {
    const error = validationResult(req);

    if (!error.isEmpty()) {
      return res
        .status(422)
        .json({ status: 422, message: MESSAGE.VALIDATOR.ERROR });
    }
    const { platform, gameId, seasonId } = req.body;
    const data = await parsePlayerRank(platform, gameId, { seasonId });

    if (!seasonId && data?.data?.platformInfo) {
      const platformInfo = data.data.platformInfo;
      const requestedHandle = typeof gameId === "string" ? gameId.trim() : "";
      const apiHandle =
        typeof platformInfo.platformUserHandle === "string" && platformInfo.platformUserHandle.trim()
          ? platformInfo.platformUserHandle.trim()
          : "";
      const canonicalHandle =
        apiHandle && (!isAccountIdentifier(apiHandle) || isAccountIdentifier(requestedHandle))
          ? apiHandle
          : (requestedHandle || apiHandle || gameId);

      if (canonicalHandle && canonicalHandle !== platformInfo.platformUserHandle) {
        platformInfo.platformUserHandle = canonicalHandle;
      }

      const rankedInfo = data?.data?.season?.rankedInfo || null;
      await addRecentSearch({
        gameId: canonicalHandle,
        platform: platform || platformInfo.platformSlug || "steam",
        nickname: canonicalHandle,
        avatar: platformInfo.avatarUrl || null,
        rating: rankedInfo?.currentRankPoint ?? null,
        rankIconUrl: rankedInfo?.iconUrl || rankedInfo?.iconFallbackUrl || null,
        rankLabel: rankedInfo?.label || null,
      });
    }

    return res.status(200).json({ status: 200, data: data });
  } catch (e) {
    return res.status(200).json({ status: 200, message: e.message });
  }
};

module.exports.getPlayerSteamName = async (req, res) => {
  try {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res
        .status(422)
        .json({ status: 422, message: MESSAGE.VALIDATOR.ERROR });
    }

    let { text } = req.body;

    if (isAllowedSteamUrl(text) && text.search(/steamcommunity\.com/) !== -1) {
      const data = await getPlayerSteamNameByUrl(text);
      return res.status(200).json({ status: 200, data });
    }

    return res.status(200).json({ status: 200 });
  } catch (e) {
    return res.status(200).json({ status: 200, message: e.message });
  }
};

module.exports.getPlayerReports = async (req, res) => {
  try {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res
        .status(422)
        .json({ status: 422, message: MESSAGE.VALIDATOR.ERROR });
    }

    const { accountId = null, playerName = null } = req.body;
    const hasPlayerName = typeof playerName === "string" && playerName.trim().length > 0;

    if (!hasPlayerName) {
      return res
        .status(422)
        .json({ status: 422, message: MESSAGE.VALIDATOR.ERROR });
    }

    const data = await getPlayerReports({ accountId, playerName });
    return res.status(200).json({ status: 200, data });
  } catch (e) {
    return res.status(200).json({ status: 200, message: e.message });
  }
};

module.exports.getLiveSnapshot = async (_req, res) => {
  try {
    const data = await getLiveSnapshot();
    res.set("Cache-Control", "public, max-age=30, stale-while-revalidate=300");
    return res.status(200).json({ status: 200, data });
  } catch (e) {
    return res.status(200).json({ status: 200, message: e.message });
  }
};

module.exports.getRecentSearches = async (_req, res) => {
  try {
    const data = await getRecentSearches();
    // Deliberately not cacheable by the browser. This list changes as a direct
    // result of the visitor's own search, so a positive max-age hides their own
    // entry from them until it expires. The 30s in-process cache already keeps
    // this endpoint off Postgres, and it is invalidated on write.
    res.set("Cache-Control", "no-cache");
    return res.status(200).json({ status: 200, data });
  } catch (e) {
    return res.status(200).json({ status: 200, message: e.message });
  }
};

module.exports.getPlayerExtras = async (req, res) => {
  try {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res
        .status(422)
        .json({ status: 422, message: MESSAGE.VALIDATOR.ERROR });
    }

    const { platform, gameId } = req.body;
    const data = await getPlayerExtras(platform, gameId);
    return res.status(200).json({ status: 200, data });
  } catch (e) {
    return res.status(200).json({ status: 200, message: e.message });
  }
};

module.exports.resolvePlayers = async (req, res) => {
  try {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res
        .status(422)
        .json({ status: 422, message: MESSAGE.VALIDATOR.ERROR });
    }

    const { platform, gameIds } = req.body;
    const data = await resolvePlayerBatch(platform, gameIds);
    return res.status(200).json({ status: 200, data });
  } catch (e) {
    return res.status(200).json({ status: 200, message: e.message });
  }
};

module.exports.locatePlayer = async (req, res) => {
  try {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res
        .status(422)
        .json({ status: 422, message: MESSAGE.VALIDATOR.ERROR });
    }

    const { platform, gameId } = req.body;
    const data = await locatePlayer(platform, gameId);
    return res.status(200).json({ status: 200, data });
  } catch (e) {
    return res.status(200).json({ status: 200, message: e.message });
  }
};

module.exports.checkPcLauncher = async (req, res) => {
  try {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res
        .status(422)
        .json({ status: 422, message: MESSAGE.VALIDATOR.ERROR });
    }

    const { platform, accountId } = req.body;
    const data = await checkPcLauncher(platform, accountId);
    return res.status(200).json({ status: 200, data });
  } catch (e) {
    return res.status(200).json({ status: 200, message: e.message });
  }
};

module.exports.getPlayerCard = async (req, res) => {
  try {
    const error = validationResult(req);
    if (!error.isEmpty()) {
      return res.status(422).send(MESSAGE.VALIDATOR.ERROR);
    }
    const { platform, gameId } = req.params || {};
    if (!platform || !gameId) {
      return res.status(400).send("platform and gameId are required");
    }

    const buffer = await getPlayerCard({ platform, gameId });
    res.set({
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=300",
      "Content-Length": buffer.length,
    });
    return res.status(200).send(buffer);
  } catch (e) {
    // The message stays in the log. "API Key Invalid" and "Rate Limit Reached"
    // are what parsePlayerRank throws, and neither is a caller's business.
    console.log(`[CARD] ${req.params?.platform}/${req.params?.gameId}: ${e.message}`);
    return res.status(500).send("Card unavailable");
  }
};

// Who waits for a match: the signal aborts when they leave before the answer.
const askerOf = (req, res) => {
  const gone = new AbortController();
  res.on("close", () => { if (!res.writableEnded) gone.abort(); });
  return { visitor: clientKey(req), signal: gone.signal };
};

const failMatch = (res, what, matchId, error) => {
  logMatchFailure(what, matchId, error);
  res.set("Cache-Control", "no-store");
  return sendFailure(res, error);
};

// The three answers about one match differ only in what they load: a Buffer with
// the finished JSON, or an object.
const matchPage = (what, load) => async (req, res) => {
  const { matchId } = req.params || {};
  try {
    const error = validationResult(req);
    if (!error.isEmpty()) {
      return res.status(422).json({ status: 422, message: MESSAGE.VALIDATOR.ERROR });
    }
    const { shard, accountId, playerName } = req.query || {};
    if (!matchId) {
      return res.status(400).json({ status: 400, message: "matchId is required" });
    }
    const who = { shard: shard || "steam", matchId, accountId: accountId || null, playerName: playerName || null };
    const data = await load(who, askerOf(req, res));
    // A finished match does not change, and the answer depends on the address alone.
    // A scoreboard whose region could not be read just now is worth asking for again.
    res.set("Cache-Control", data.region === null ? "no-store" : "public, max-age=86400");
    if (!Buffer.isBuffer(data)) return res.status(200).json({ status: 200, data });
    return res.status(200).type("json").send(Buffer.concat([Buffer.from('{"status":200,"data":'), data, Buffer.from("}")]));
  } catch (e) {
    return failMatch(res, what, matchId, e);
  }
};

module.exports.getMatchReplay = matchPage("replay", getMatchReplay);
module.exports.getMatchAnalysis = matchPage("analysis", getMatchAnalysis);
module.exports.getMatchScoreboard = matchPage("scoreboard", getMatchScoreboard);

module.exports.getPlayerHeatmapAggregate = async (req, res) => {
  try {
    const error = validationResult(req);
    if (!error.isEmpty()) {
      return res.status(422).json({ status: 422, message: MESSAGE.VALIDATOR.ERROR });
    }
    // `?? "steam"` rather than a destructuring default: the validator is
    // optional({ nullable: true }), so an explicit null is a body it accepts,
    // and a default only fires on undefined -- the null went straight through
    // to shardForMatch, which throws "Invalid shard".
    const { accountId = null, playerName = null, map = null, matchIds = [] } = req.body || {};
    const shard = req.body?.shard ?? "steam";
    if (!accountId && !playerName) {
      return res.status(400).json({ status: 400, message: "accountId or playerName is required" });
    }
    if (!map) {
      return res.status(400).json({ status: 400, message: "map is required" });
    }

    const { failed } = await warmHeatmapMatches({ shard, matchIds, accountId, playerName }, askerOf(req, res));

    const key = aggregateKey({ shard: shardForMatch(shard), accountId, playerName, rawMapName: map });
    const aggregate = await getAggregate({ key });
    return res.status(200).json({
      status: 200,
      data: {
        map,
        mapMax: getMapMeta(map).mapMax,
        layers: aggregate.layers,
        matchesCount: aggregate.matchesCount,
        failed,
      },
    });
  } catch (e) {
    return failMatch(res, "heatmap", req.body?.map, e);
  }
};

const NAME_LENGTH = 64;

// isIn and isLength look at each element of an array, so the type comes first.
const oneOf = (chain, values) => chain.isString().bail().isIn(values);
const shortText = (chain, max = NAME_LENGTH) =>
  chain.isString().bail().trim().isLength({ min: 1, max }).not().matches(/\p{Cc}/u);
const optionalText = (chain) =>
  chain.optional({ nullable: true }).isString().bail().trim().isLength({ max: NAME_LENGTH }).not().matches(/\p{Cc}/u);
// PUBG names a match by a UUID. Anything else is not worth a question to it.
const matchId = (chain) => chain.isString().bail().matches(/^[0-9a-f-]{36}$/i);
// Without the request-level bail the item checks still walk the whole list.
const shortList = (chain, limits) => chain.isArray(limits).bail({ level: "request" });

module.exports.validate = (method) => {
  switch (method) {
    case "getPlayerData": {
      return [
        oneOf(body("platform"), ANY_CONFIG.PLATFORMS),
        shortText(body("gameId")),
        optionalText(body("seasonId")),
      ];
    }
    case "getPlayerSteamName": {
      return [shortText(body("text"), 300)];
    }
    case "getPlayerReports": {
      return [optionalText(body("accountId")), optionalText(body("playerName"))];
    }
    case "getPlayerExtras":
    case "locatePlayer": {
      return [oneOf(body("platform"), ANY_CONFIG.PLATFORMS), shortText(body("gameId"))];
    }
    case "checkPcLauncher": {
      return [
        oneOf(body("platform"), ANY_CONFIG.PLATFORMS),
        body("accountId").isString().bail().matches(/^account\.[0-9a-f]{32}$/i),
      ];
    }
    case "resolvePlayers": {
      return [
        oneOf(body("platform"), ANY_CONFIG.PLATFORMS),
        shortList(body("gameIds"), { min: 1, max: 10 }),
        shortText(body("gameIds.*")),
      ];
    }
    case "getPlayerHeatmapAggregate": {
      return [
        oneOf(body("shard").optional({ nullable: true }), ALLOWED_SHARDS),
        optionalText(body("accountId")),
        optionalText(body("playerName")),
        optionalText(body("map")),
        shortList(body("matchIds").optional({ nullable: true }), { max: 12 }),
        matchId(body("matchIds.*")),
      ];
    }
    case "getPlayerCard": {
      return [oneOf(param("platform"), ANY_CONFIG.PLATFORMS), shortText(param("gameId"))];
    }
    case "getMatchReplay":
    case "getMatchScoreboard":
    case "getMatchAnalysis": {
      return [
        matchId(param("matchId")),
        oneOf(query("shard").optional({ nullable: true }), ALLOWED_SHARDS),
        optionalText(query("accountId")),
        optionalText(query("playerName")),
      ];
    }
    default:
      break;
  }
};
