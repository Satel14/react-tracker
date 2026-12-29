const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");

process.env.RESEND_API_KEY = "re_stubbed_key";
const { Resend } = require("resend");
const registerRoutes = require("../routes/articles");

// The whole way of a report: validators, limiter, handler and the mail service's
// own client. Only the network is a stand-in.
const realFetch = globalThis.fetch;
let server;
let base;
let mails;
let reply;
let visitor = 0;

before(async () => {
  globalThis.fetch = async (_url, options) => {
    mails.push(JSON.parse(options.body));
    return reply();
  };
  const app = express();
  app.use(express.json());
  registerRoutes(app);
  server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  globalThis.fetch = realFetch;
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => {
  mails = [];
  reply = () => Response.json({ id: "stubbed" });
  visitor += 1;
});

const form = (fields) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", "cf-connecting-ip": `203.0.113.${visitor}` },
  body: JSON.stringify({ description: "the map does not load", ...fields }),
});

const send = async (fields) => {
  const res = await realFetch(`${base}/api/bugreport/send`, form(fields));
  return { status: res.status, body: await res.json() };
};

// Closes the connection once the mail is on its way, before there is an answer.
const sendAndLeave = () =>
  new Promise((resolve) => {
    const { body, ...options } = form();
    const request = http.request(`${base}/api/bugreport/send`, { ...options, agent: false }, resolve);
    request.on("error", () => {});
    server.once("connection", (socket) => {
      const left = new Promise((done) => socket.once("close", done));
      const answer = reply;
      reply = async () => {
        reply = answer;
        request.destroy();
        await left;
        setImmediate(resolve);
        return answer();
      };
    });
    request.end(body);
  });

test("the form is the only thing these routes serve", () => {
  const registered = [];
  registerRoutes({
    get: (path) => registered.push(`GET ${path}`),
    post: (path) => registered.push(`POST ${path}`),
  });
  assert.deepEqual(registered, ["POST /api/bugreport/send"]);
});

test("an answer to a report goes to the person who wrote it", async () => {
  assert.equal((await send({ email: "me@example.com" })).status, 200);
  assert.equal(mails[0].reply_to, "me@example.com");
});

test("a space before or after the address does not matter", async () => {
  for (const email of ["me@example.com ", " me@example.com", "\tme@example.com\n"]) {
    mails = [];
    assert.equal((await send({ email })).status, 200, JSON.stringify(email));
    assert.equal(mails[0].reply_to, "me@example.com");
  }
});

test("without an address there is nobody to answer", async () => {
  for (const email of [undefined, null, "", "  "]) {
    mails = [];
    assert.equal((await send({ email })).status, 200, JSON.stringify(email));
    assert.equal(mails[0].reply_to, undefined);
  }
});

test("one address, not a list of them", async () => {
  for (const email of [["me@example.com"], ["a@example.com", "b@example.com"], { 0: "a@example.com" }, "a@example.com, b@example.com"]) {
    assert.equal((await send({ email })).status, 422, JSON.stringify(email));
  }
  assert.deepEqual(mails, []);
});

test("a form that was turned away does not use up an attempt", async () => {
  for (let i = 0; i < 7; i += 1) assert.equal((await send({ email: "me@gmail" })).status, 422);
  assert.equal((await send({ email: "me@gmail.com" })).status, 200);
});

test("a broken mail service is not asked without end", async () => {
  reply = () => Response.json({ statusCode: 500, name: "application_error", message: "down" }, { status: 500 });
  for (let i = 0; i < 5; i += 1) assert.equal((await send()).status, 502);
  assert.equal((await send()).status, 429);
  assert.equal(mails.length, 5);
});

// The mail service may turn a whole message away for a field it cannot use.
test("an unusual address does not cost the report", async () => {
  assert.equal((await send({ email: "їжак@example.com" })).status, 200);
  assert.equal(mails[0].reply_to, undefined);
  assert.match(mails[0].html, /їжак@example\.com/);
});

test("five reports an hour are still the limit", async () => {
  for (let i = 0; i < 5; i += 1) assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 429);
  assert.equal((await send()).status, 429);
  assert.equal(mails.length, 5);
});

test("a report counts even when its sender does not wait for the answer", async () => {
  for (let i = 0; i < 5; i += 1) await sendAndLeave();
  assert.equal((await send()).status, 429);
  assert.equal(mails.length, 5);
});

test("what went wrong here is not the visitor's to read", async (t) => {
  t.mock.method(console, "error", () => {});
  const emails = new Resend("re_x").emails;
  t.mock.method(Object.getPrototypeOf(emails), "send", async () => { throw new Error("secret detail"); });

  const { status, body } = await send();
  assert.equal(status, 500);
  assert.deepEqual(body, { status: 500, message: "Failed to send bug report" });
  assert.match(String(console.error.mock.calls[0].arguments.at(-1)?.stack), /secret detail/);
});
