const { test } = require("node:test");
const assert = require("node:assert/strict");
const { asyncRoutes } = require("./asyncRoute");

const collect = () => {
  const registered = [];
  const add = (method) => (path, ...handlers) => registered.push({ method, path, handlers });
  return { registered, router: { get: add("get"), post: add("post") } };
};

test("a handler that fails outside its own try hands the error to express", async () => {
  const { registered, router } = collect();
  asyncRoutes(router).get("/x", async () => { throw new TypeError("boom"); });

  let passed;
  await registered[0].handlers[0]({}, {}, (error) => { passed = error; });
  assert.equal(passed?.message, "boom");
});

test("a synchronous throw is handed over as well, and success calls nothing", async () => {
  const { registered, router } = collect();
  const routes = asyncRoutes(router);
  routes.post("/sync", () => { throw new Error("sync"); });
  routes.post("/ok", async (_req, res) => { res.done = true; });

  const errors = [];
  await registered[0].handlers[0]({}, {}, (error) => errors.push(error));
  const res = {};
  await registered[1].handlers[0]({}, res, (error) => errors.push(error));
  assert.deepEqual(errors.map((e) => e.message), ["sync"]);
  assert.equal(res.done, true);
});

test("everything before the handler is registered as it is", () => {
  const { registered, router } = collect();
  const limiter = () => {};
  const validators = [() => {}, () => {}];
  asyncRoutes(router).get("/x", limiter, validators, async () => {});
  assert.equal(registered[0].handlers[0], limiter);
  assert.equal(registered[0].handlers[1], validators);
  assert.equal(registered[0].handlers.length, 3);
});
