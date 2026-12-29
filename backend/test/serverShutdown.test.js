const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const net = require("node:net");
const path = require("node:path");

const BACKEND_ROOT = path.join(__dirname, "..");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const freePort = async () => {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  return port;
};

const knock = (port) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.on("connect", () => { socket.destroy(); resolve("let in"); });
    socket.on("error", (error) => resolve(error.code));
  });

test("a server asked to stop finishes what it has begun and then ends", async (t) => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["-r", "./test/fixtures/slowWorld.cjs", "server.js"], {
    cwd: BACKEND_ROOT,
    env: { ...process.env, NODE_ENV: "production", PORT: String(port), CORS_ORIGIN: "https://site.example" },
    stdio: ["ignore", "pipe", "inherit", "ipc"],
  });
  t.after(() => child.kill("SIGKILL"));
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  const said = async (text) => {
    for (let i = 0; i < 600 && !output.includes(text); i += 1) await wait(50);
    assert.ok(output.includes(text), `never said "${text}"`);
  };
  const ended = once(child, "exit");
  await said("Listening");

  const post = async (route, body) => {
    const res = await fetch(base + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return res.json();
  };

  // A connection somebody keeps open without using it, as proxies do.
  const idle = net.connect(port, "127.0.0.1");
  idle.write("GET /robots.txt HTTP/1.1\r\nHost: x\r\n\r\n");
  await once(idle, "data");
  idle.on("error", () => {});
  t.after(() => idle.destroy());

  const running = post("/api/player/steamid", { text: "steamcommunity.com/id/neo" });
  const lookup = await post("/api/player/rank", { platform: "steam", gameId: "Known" });
  assert.equal(lookup.data.data.platformInfo.platformUserHandle, "Known"); // its row is still being saved

  if (process.platform === "win32") child.send("SIGTERM");
  else child.kill("SIGTERM");
  await said("asked to stop");

  assert.equal(await knock(port), "ECONNREFUSED");
  assert.equal((await running).data, "neo", "an answer that was being prepared still arrives");

  const tooLate = new Promise((resolve) => { setTimeout(resolve, 15_000, ["still running"]).unref(); });
  const [code, signal] = await Promise.race([ended, tooLate]);
  assert.deepEqual([code, signal], [0, null]);
  assert.match(output, /row saved[^]*pool ended/);
});
