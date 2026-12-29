const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const BACKEND_ROOT = path.join(__dirname, "..");

const listensOn = (env) => {
  const { stdout, stderr } = spawnSync(process.execPath, ["-r", "./test/fixtures/printListen.cjs", "server.js"], {
    cwd: BACKEND_ROOT,
    env: { ...process.env, DATABASE_URL: "", ...env },
    encoding: "utf8",
  });
  const line = /^listen (.*)$/m.exec(stdout);
  assert.ok(line, stderr);
  return JSON.parse(line[1]);
};

// It runs with the owner's real keys and accepts any origin.
test("in development only this machine can reach the server", () => {
  assert.deepEqual(listensOn({ NODE_ENV: "development" }), { port: "3003", host: "127.0.0.1" });
  assert.deepEqual(listensOn({ NODE_ENV: "" }), { port: "3003", host: "127.0.0.1" });
});

test("in production it listens on every address, as the host needs", () => {
  assert.deepEqual(listensOn({ NODE_ENV: "production", PORT: "8123" }), { port: "8123", host: null });
});
