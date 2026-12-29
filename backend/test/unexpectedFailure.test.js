const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const net = require("node:net");
const path = require("node:path");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The real server.js: what no handler caught ends there.
test("a failure nobody caught is logged with its stack, and the visitor does not see it", async (t) => {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();

  const child = spawn(process.execPath, ["-r", "./test/fixtures/brokenHealthz.cjs", "server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, NODE_ENV: "production", PORT: String(port), CORS_ORIGIN: "https://site.example", DATABASE_URL: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill());
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
  const said = async (pattern) => {
    for (let i = 0; i < 300 && !pattern.test(output); i += 1) await wait(50);
    assert.match(output, pattern);
  };
  await said(/Listening/);

  const res = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { status: 500, message: "Something went wrong" });
  await said(/\[API\] GET \/healthz: Error: nobody expected this\s+at /);
});
