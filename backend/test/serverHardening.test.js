const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");

// The real server.js in a process of its own: what is checked here is wired up
// there and nowhere else.
const BACKEND_ROOT = path.join(__dirname, "..");
let child;
let base;

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ["-r", "./test/fixtures/offline.cjs", "server.js"], {
    cwd: BACKEND_ROOT,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      CORS_ORIGIN: "https://site.example",
      DATABASE_URL: "",
      RESEND_API_KEY: "",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i += 1) {
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server.js never answered");
});
after(() => child.kill());

const json = async (url, options) => {
  const res = await fetch(base + url, options);
  return { status: res.status, headers: res.headers, body: await res.json() };
};

test("an odd census query gets the published window and the process stays up", async () => {
  const { uptime } = (await json("/healthz")).body;
  for (const query of ["days=7", "days=90", "days=1.5", "days[]=1", "days[a]=1", "days[toString]=1", "days[0][valueOf]=1"]) {
    const res = await json(`/api/census/distribution?${query}`);
    assert.equal(res.status, 200, query);
    assert.equal(res.body.data.days, 7, query);
  }
  assert.ok((await json("/healthz")).body.uptime >= uptime, "the process was restarted");
  assert.equal(child.exitCode, null);
});

test("an unknown address is answered in the envelope every other answer uses", async () => {
  for (const [url, method] of [["/api/nothing", "GET"], ["/api/player/rank", "GET"], ["/nothing", "POST"]]) {
    const res = await json(url, { method });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { status: 404, message: "Not found" });
  }
});

test("a body far larger than any real one is refused unread", async () => {
  const res = await json("/api/player/rank", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ platform: "steam", gameId: "x".repeat(40_000) }),
  });
  assert.equal(res.status, 413);
});

test("the longest bug report the form allows still fits", async () => {
  const res = await json("/api/bugreport/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "ї".repeat(100), description: "ї".repeat(5000) }),
  });
  assert.notEqual(res.status, 413);
  assert.notEqual(res.status, 422);
});

test("another site's pages cannot use the API through a visitor's browser", async () => {
  const from = (site, dest) => ({ headers: { "Sec-Fetch-Site": site, "Sec-Fetch-Dest": dest } });

  assert.equal((await json("/api/seasons/nowhere", from("cross-site", "image"))).status, 403);
  assert.equal((await json("/api/seasons/nowhere", from("cross-site", "empty"))).status, 403);
  const ahead = { headers: { "Sec-Fetch-Site": "none", "Sec-Fetch-Dest": "document", "Sec-Purpose": "prefetch" } };
  assert.equal((await json("/api/seasons/nowhere", ahead)).status, 403, "fetched ahead on a foreign page's word");

  assert.equal((await json("/api/census/distribution", from("same-site", "empty"))).status, 200, "the site itself");
  assert.equal((await json("/api/census/distribution", from("none", "document"))).status, 200, "a typed address");
  assert.equal((await json("/api/census/distribution", from("cross-site", "document"))).status, 200, "a followed link");
  assert.equal((await json("/api/census/distribution")).status, 200, "no browser at all");

  const card = await fetch(`${base}/api/player/nintendo/x/card.png`, from("cross-site", "image"));
  assert.equal(card.status, 422, "the share card is meant for other sites");
});

test("one visitor cannot use up PUBG for everybody", async () => {
  const lookUp = (visitor, route, name) =>
    json(`/api/player/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": visitor },
      body: JSON.stringify({ platform: "steam", gameId: name }),
    });
  const board = (visitor) =>
    json("/api/leaderboard/pc-eu/squad?season=division.bro.official.pc-2018-44", { headers: { "cf-connecting-ip": visitor } });

  const answers = [];
  for (let i = 0; i < 40; i += 1) answers.push((await lookUp("203.0.113.50", "rank", `one${i}`)).body.message);
  for (let i = 0; i < 10; i += 1) await lookUp("203.0.113.50", "locate", `two${i}`);
  assert.match(answers[0], /did not answer/, "the first lookups do go out");
  assert.match((await board("203.0.113.50")).body.message, /Rate Limit/, "the share is spent");
  assert.match((await board("203.0.113.51")).body.message, /did not answer/, "a neighbour has their own");
});

test("/healthz counts what leaves, and boards and files apart", async () => {
  const egress = async () => (await json("/healthz")).body.egress;
  const before = await egress();
  for (let i = 0; i < 12; i += 1) await json("/api/census/distribution");
  const pages = await egress();
  assert.ok(pages.totalKb > before.totalKb, JSON.stringify(pages));
  assert.equal(pages.heavyKb, before.heavyKb);
  for (let i = 0; i < 12; i += 1) await json("/api/leaderboard/nowhere/squad");
  assert.ok((await egress()).heavyKb > pages.heavyKb);
});

// The daily allowance is reckoned in compressed bytes, a twelfth of a replay.
// This one is too short to be worth it, and still says that it could have been.
test("answers leave compressed", async () => {
  assert.match((await json("/healthz")).headers.get("vary"), /accept-encoding/i);
});

test("a loop gets empty answers on every address, and only the one who runs it", async () => {
  const ask = (url, visitor) => fetch(base + url, { headers: visitor ? { "cf-connecting-ip": visitor } : {} });
  const counted = (await json("/healthz")).body.egress.totalKb;
  for (let i = 0; i < 170; i += 1) await (await ask(i % 2 ? "/healthz" : "/nothing", "203.0.113.77")).arrayBuffer();
  const refused = await ask("/healthz", "203.0.113.77");
  assert.equal(refused.status, 429);
  assert.equal(await refused.text(), "");
  assert.equal(refused.headers.get("content-security-policy"), null);

  assert.equal((await ask("/healthz", "203.0.113.78")).status, 200);
  const healthz = await ask("/healthz");
  assert.equal(healthz.status, 200, "the host's own check");
  assert.ok((await healthz.json()).egress.totalKb > counted + 50, "these addresses count towards the day as well");
});

test("security headers and the origin list are in force", async () => {
  const ok = await json("/healthz", { headers: { Origin: "https://site.example" } });
  assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://site.example");
  assert.equal((await json("/api/player/live", { headers: { Origin: "https://other.example" } })).status, 403);
});

test("a browser may remember the permission to post for two hours", async () => {
  const preflight = (origin) =>
    fetch(`${base}/api/player/rank`, {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
    });

  const ours = await preflight("https://site.example");
  assert.equal(ours.status, 204);
  assert.equal(ours.headers.get("access-control-allow-origin"), "https://site.example");
  assert.equal(ours.headers.get("access-control-max-age"), "7200");
  assert.equal((await preflight("https://other.example")).headers.get("access-control-max-age"), null);
});

test("/healthz says how close the process is to its memory limit", async () => {
  const { memory, node } = (await json("/healthz")).body;
  for (const key of ["rssMb", "heapUsedMb", "heapLimitMb"]) assert.ok(Number.isInteger(memory[key]) && memory[key] > 0, key);
  assert.ok(memory.heapUsedMb < memory.heapLimitMb);
  assert.equal(node, process.versions.node);
});

test("idle connections outlive the proxy's reuse of them", async () => {
  const socket = net.connect(new URL(base).port, "127.0.0.1");
  const answer = await new Promise((resolve, reject) => {
    let text = "";
    socket.on("error", reject);
    socket.on("data", (chunk) => { text += chunk; if (/\r\n\r\n/.test(text)) resolve(text); });
    socket.write("GET /robots.txt HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\n\r\n");
  });
  socket.destroy();
  assert.ok(Number(/Keep-Alive: timeout=(\d+)/i.exec(answer)?.[1]) >= 100, answer);
});
