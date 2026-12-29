const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { closeGracefully, LIMIT_MS } = require("./gracefulShutdown");

const start = async (handler) => {
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, url: `http://127.0.0.1:${server.address().port}` };
};
const stop = (server, options) =>
  new Promise((resolve) => closeGracefully({ server, cleanUp: async () => {}, exit: resolve, ...options }));

test("an answer that never ends does not hold the process past the limit", async () => {
  const { server, url } = await start(() => {});
  const stuck = fetch(url).catch(() => {});
  await once(server, "request");

  const startedAt = performance.now();
  await stop(server, { limitMs: 150 });
  const took = performance.now() - startedAt;
  assert.ok(took >= 140 && took < 10_000, `${took} ms`);
  server.closeAllConnections();
  await stuck;
});

test("a clean-up that hangs or fails does not hold it either", async () => {
  const hanging = await start((_req, res) => res.end());
  await stop(hanging.server, { limitMs: 150, cleanUp: () => new Promise(() => {}) });

  const failing = await start((_req, res) => res.end());
  assert.equal(await stop(failing.server, { cleanUp: async () => { throw new Error("pool"); } }), 0);
});

test("the clean-up waits for the last answer", async () => {
  const order = [];
  const { server, url } = await start((_req, res) => setTimeout(() => { order.push("answered"); res.end("ok"); }, 150));
  const answer = fetch(url).then((res) => res.text());
  await once(server, "request");

  await stop(server, { cleanUp: async () => order.push("cleaned up") });
  assert.equal(await answer, "ok");
  assert.deepEqual(order, ["answered", "cleaned up"]);
});

test("the host's half minute is enough", () => {
  assert.ok(LIMIT_MS <= 25_000);
});
