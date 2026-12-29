const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const zlib = require("node:zlib");
const { fetchTelemetryEvents, fetchPubgJson } = require("./pubgTelemetry");
const { failureCode } = require("./failure");

// A real server, because what is checked is how a download behaves: compressed,
// in pieces, refused, cut off.
const events = Array.from({ length: 4000 }, (_, n) => ({ _T: n % 4 ? "LogNoise" : "LogKill", n, filler: "x".repeat(200) }));
const packed = zlib.gzipSync(JSON.stringify(events));
const asked = [];
const headers = [];
const answers = {
  "/ok": (res) => {
    res.writeHead(200, { "content-encoding": "gzip" });
    res.end(packed);
  },
  "/plain": (res) => { res.writeHead(200); res.end(JSON.stringify(events)); },
  // Some hosts turn away a client they do not know, or send it elsewhere.
  "/fetch-only": (res, req) => (req.headers["sec-fetch-mode"] ? answers["/ok"](res) : answers["/refused"](res)),
  "/moved": (res) => { res.writeHead(302, { location: "/ok" }); res.end(); },
  "/half-packed": (res) => {
    res.writeHead(200, { "content-encoding": "gzip" });
    res.end(packed.subarray(0, packed.length / 2));
  },
  "/cut-off": (res) => {
    res.writeHead(200, { "content-length": 1000 });
    res.write('[{"_T":"LogKill"},');
    setTimeout(() => res.destroy(), 20);
  },
  "/refused": (res) => { res.writeHead(503); res.end("no"); },
  "/gone": (res) => { res.writeHead(404); res.end("{}"); },
  "/busy": (res) => { res.writeHead(429); res.end("{}"); },
  "/page": (res) => { res.writeHead(200); res.end("<html>"); },
  "/silent": () => {},
  "/stuck": (res) => { res.writeHead(200); res.write('[{"_T":"LogKill"},'); },
};
let server;
let base;
before(async () => {
  server = http.createServer((req, res) => {
    asked.push(req.url);
    headers.push(req.headers);
    answers[req.url](res, req);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const kills = { lobby: new Set(["LogKill"]) };
const codeOf = (promise) => promise.then(() => "ok", failureCode);

test("a compressed file is read as it arrives, wanted events only", async () => {
  const got = await fetchTelemetryEvents(`${base}/ok`, kills);
  assert.equal(got.length, 1000);
  assert.deepEqual(got[1], events[4]);
});

test("an ordinary file takes one request, packed or not", async () => {
  for (const url of ["/ok", "/plain"]) {
    asked.length = 0;
    assert.equal((await fetchTelemetryEvents(base + url, kills)).length, 1000, url);
    assert.deepEqual(asked, [url]);
  }
});

test("what the direct download cannot open, fetch does", async () => {
  for (const url of ["/fetch-only", "/moved"]) {
    assert.equal((await fetchTelemetryEvents(base + url, kills)).length, 1000, url);
  }
});

// Minutes pass between two matches, and a slow reader takes seconds for one: a
// connection kept open for the next file is often closed by the other side.
test("every file is asked for packed and on a connection of its own", async () => {
  headers.length = 0;
  await fetchTelemetryEvents(`${base}/ok`, kills);
  await fetchTelemetryEvents(`${base}/fetch-only`, kills);
  assert.deepEqual(headers.map((h) => [h.connection, /gzip/.test(h["accept-encoding"])]), Array(3).fill(["close", true]));
});

test("a host that falls silent is given up on after half a minute", { timeout: 10_000 }, async (t) => {
  const { timeout } = AbortSignal;
  const limits = [];
  t.mock.method(AbortSignal, "timeout", (ms) => { limits.push(ms); return timeout.call(AbortSignal, 50); });
  for (const url of ["/silent", "/stuck"]) assert.equal(await codeOf(fetchTelemetryEvents(base + url, kills)), "unavailable", url);
  assert.deepEqual(limits, [30_000, 30_000]);
});

test("a host that refuses, cuts off or is not there is unavailable", async () => {
  assert.equal(await codeOf(fetchTelemetryEvents(`${base}/refused`, kills)), "unavailable");
  assert.equal(await codeOf(fetchTelemetryEvents(`${base}/cut-off`, kills)), "unavailable");
  assert.equal(await codeOf(fetchTelemetryEvents(`${base}/half-packed`, kills)), "unavailable");
  assert.equal(await codeOf(fetchTelemetryEvents("http://127.0.0.1:1/x", kills)), "unavailable");
  assert.equal(await codeOf(fetchPubgJson("http://127.0.0.1:1/x")), "unavailable");
  assert.equal(await codeOf(fetchPubgJson(`${base}/refused`)), "unavailable");
});

test("a match record that is gone or rationed keeps its own code", async () => {
  assert.equal(await codeOf(fetchPubgJson(`${base}/gone`)), "not_found");
  assert.equal(await codeOf(fetchPubgJson(`${base}/busy`)), "rate_limited");
});

test("a file that cannot be understood is our error to look at, not an outage", async () => {
  assert.equal(await codeOf(fetchTelemetryEvents(`${base}/page`, kills)), "error");
});
