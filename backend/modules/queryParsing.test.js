const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const bodyParser = require("body-parser");

// qs reads every query string this API receives. It arrives through express, so
// an update there can change parsing on every endpoint at once.
const request = (app, { path, body }) =>
  new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      const req = http.request(
        {
          port: server.address().port,
          path,
          method: body ? "POST" : "GET",
          headers: body ? { "content-type": "application/x-www-form-urlencoded" } : {},
        },
        (res) => {
          let raw = "";
          res.on("data", (c) => { raw += c; });
          res.on("end", () => {
            server.close();
            resolve(JSON.parse(raw));
          });
        }
      );
      req.on("error", (e) => { server.close(); reject(e); });
      if (body) req.write(body);
      req.end();
    });
  });

const echoApp = () => {
  const app = express();
  app.use(bodyParser.urlencoded({ extended: true }));
  app.get("/echo", (req, res) => res.json(req.query));
  app.post("/echo", (req, res) => res.json(req.body));
  return app;
};

test("the extended query parser still reads a flat query string", async () => {
  const got = await request(echoApp(), { path: "/echo?shard=steam&name=Player" });
  assert.deepEqual(got, { shard: "steam", name: "Player" });
});

test("the extended query parser still reads nested and repeated keys", async () => {
  // This is the whole reason the parser is `extended` rather than `simple`:
  // bracket syntax and repeated keys have to keep producing objects and arrays.
  const got = await request(echoApp(), { path: "/echo?a[b]=1&list=x&list=y" });
  assert.deepEqual(got, { a: { b: "1" }, list: ["x", "y"] });
});

test("urlencoded bodies still parse, nesting included", async () => {
  const got = await request(echoApp(), { path: "/echo", body: "p1=steam%3AA&slot[0]=one" });
  assert.deepEqual(got, { p1: "steam:A", slot: ["one"] });
});

test("query parsing does not pollute Object.prototype", async () => {
  // qs has shipped prototype-pollution fixes more than once.
  const got = await request(echoApp(), { path: "/echo?__proto__[polluted]=yes" });
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(got.polluted, undefined);
});
