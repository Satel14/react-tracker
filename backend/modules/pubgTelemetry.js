const PUBG_API_KEY = process.env.PUBG_API_KEY || "";
const { assertShard } = require("./pubgUrlSafety");

const MATCH_TIMEOUT_MS = 10 * 1000;
// Covers reading the body too. A whole match takes 6-9 s on a tenth of a CPU,
// and everybody else's match waits behind this one.
const TELEMETRY_TIMEOUT_MS = 30 * 1000;

const failure = (message, details) => Object.assign(new Error(message), details);

const readWithin = async (timeoutMs, url, headers, read) => {
  try {
    return await read(await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) }));
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      throw failure("PUBG did not answer. Please try again in a minute.", { unreachable: true, cause: error });
    }
    throw error;
  }
};

function shardForMatch(shard) {
  const normalized = assertShard(shard);
  if (normalized === "psn" || normalized === "xbox") return "console";
  return normalized;
}

async function fetchPubgJson(url, useApiKey = false) {
  const headers = { Accept: "application/vnd.api+json" };
  if (useApiKey) headers.Authorization = `Bearer ${PUBG_API_KEY}`;

  return readWithin(MATCH_TIMEOUT_MS, url, headers, (response) => {
    if (!response.ok) {
      const { status } = response;
      if (status === 404) throw failure("Match not found", { status });
      if (status === 401) throw failure("API Key Invalid", { status });
      if (status === 429) throw failure("Rate Limit Reached", { status });
      throw failure(`PUBG fetch failed: ${status}`, { status });
    }
    return response.json();
  });
}

async function fetchTelemetryJson(url) {
  const text = await readWithin(TELEMETRY_TIMEOUT_MS, url, { Accept: "application/json" }, (response) => {
    if (!response.ok) throw failure(`Telemetry fetch failed: ${response.status}`, { status: response.status });
    return response.text();
  });
  return { telemetry: JSON.parse(text), bytes: Buffer.byteLength(text) };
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
  shardForMatch,
  fetchPubgJson,
  fetchTelemetryJson,
  fetchTelemetryHead,
  findTelemetryUrl,
};
