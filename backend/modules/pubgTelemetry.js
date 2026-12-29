const http = require("node:http");
const https = require("node:https");
const zlib = require("node:zlib");
const { pipeline } = require("node:stream");

const PUBG_API_KEY = process.env.PUBG_API_KEY || "";
const { assertShard } = require("./pubgUrlSafety");
const { createTelemetryReader } = require("./telemetryReader");

const MATCH_TIMEOUT_MS = 10 * 1000;
// Covers reading the body too. A whole match takes 6-9 s on a tenth of a CPU,
// and everybody else's match waits behind this one.
const TELEMETRY_TIMEOUT_MS = 30 * 1000;

const failure = (message, details) => Object.assign(new Error(message), details);

const unreachable = (cause) =>
  failure("PUBG did not answer. Please try again in a minute.", { unreachable: true, cause });

async function ask(url, headers, signal) {
  try {
    return await fetch(url, { headers, signal });
  } catch (error) {
    throw unreachable(error);
  }
}

// fetch hands an unpacked body over in 16 KB pieces, which for a match costs two
// seconds on a tenth of a CPU. This is the same request with larger pieces; null
// when it does not open, and then fetch is asked and says why.
const openInLargePieces = (url, signal) =>
  new Promise((resolve) => {
    const headers = { Accept: "application/json", "Accept-Encoding": "gzip", "User-Agent": "node" };
    const request = (url.startsWith("https:") ? https : http).get(url, { headers, signal, agent: false }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        resolve(null);
      } else if (response.headers["content-encoding"] === "gzip") {
        resolve(pipeline(response, zlib.createGunzip({ chunkSize: 256 * 1024 }), () => {}));
      } else resolve(response);
    });
    request.on("error", () => resolve(null));
  });

// A download can break off halfway, which is no fault of whoever reads it.
async function* piecesOf(body) {
  try {
    yield* body;
  } catch (error) {
    throw unreachable(error);
  }
}

function shardForMatch(shard) {
  const normalized = assertShard(shard);
  if (["psn", "xbox", "xbl"].includes(normalized)) return "console";
  return normalized;
}

async function fetchPubgJson(url, useApiKey = false) {
  const headers = { Accept: "application/vnd.api+json" };
  if (useApiKey) headers.Authorization = `Bearer ${PUBG_API_KEY}`;

  const response = await ask(url, headers, AbortSignal.timeout(MATCH_TIMEOUT_MS));
  if (!response.ok) {
    const { status } = response;
    if (status === 404) throw failure("Match not found", { status });
    if (status === 401) throw failure("API Key Invalid", { status });
    if (status === 429) throw failure("Rate Limit Reached", { status });
    throw failure(`PUBG fetch failed: ${status}`, { status });
  }
  try {
    return await response.json();
  } catch (error) {
    throw unreachable(error);
  }
}

// The events of a match that `wanted` names, see telemetryReader.js. Every file gets a
// connection of its own: the other side closes one that is kept open, sometimes before
// the next match and sometimes under a slow reader, and either fails the download.
async function fetchTelemetryEvents(url, wanted) {
  const signal = AbortSignal.timeout(TELEMETRY_TIMEOUT_MS);
  let body = await openInLargePieces(url, signal);
  if (!body) {
    const response = await ask(url, { Accept: "application/json", Connection: "close" }, signal);
    if (!response.ok) throw failure(`Telemetry fetch failed: ${response.status}`, { status: response.status });
    ({ body } = response);
  }
  const reader = createTelemetryReader(wanted);
  for await (const piece of piecesOf(body)) reader.push(piece);
  return reader.end();
}

// Telemetry files run ~24 MB, and the one field the match cards want -- the
// server region -- sits in the first events. The CDN honours Range and gzips
// the body, so a few kilobytes over the wire arrive as a few hundred of JSON.
// This host is not the rate-limited API and needs no key.
const TELEMETRY_HEAD_BYTES = 16 * 1024;
const TELEMETRY_HEAD_TIMEOUT_MS = 3000;

async function fetchTelemetryHead(url, bytes = TELEMETRY_HEAD_BYTES) {
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", Range: `bytes=0-${bytes - 1}` },
      signal: AbortSignal.timeout(TELEMETRY_HEAD_TIMEOUT_MS),
    });

    if (!response.ok) return null;
    // 206 means a range was served. Anything else means the whole file is on
    // its way, so drop the stream rather than download megabytes for two
    // letters.
    if (response.status !== 206) {
      await response.body?.cancel?.();
      return null;
    }

    return await response.text();
  } catch {
    return null;
  }
}

function findTelemetryUrl(matchPayload) {
  const included = Array.isArray(matchPayload?.included) ? matchPayload.included : [];
  const assetRefs = matchPayload?.data?.relationships?.assets?.data || [];
  const assetIds = new Set(assetRefs.map((ref) => ref?.id).filter(Boolean));

  for (const item of included) {
    if (item?.type !== "asset") continue;
    if (assetIds.size && !assetIds.has(item.id)) continue;
    const url = item?.attributes?.URL;
    if (typeof url === "string" && url.startsWith("http")) return url;
  }
  return null;
}

module.exports = {
  TELEMETRY_TIMEOUT_MS,
  shardForMatch,
  fetchPubgJson,
  fetchTelemetryEvents,
  fetchTelemetryHead,
  findTelemetryUrl,
};
