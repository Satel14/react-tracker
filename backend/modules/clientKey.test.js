const { test } = require("node:test");
const assert = require("node:assert/strict");
const { clientKey } = require("./clientKey");

const request = (header, ip) => ({ ip, get: (name) => (name === "cf-connecting-ip" ? header : undefined) });

test("the key is the visitor's address, not the proxy's", () => {
  assert.equal(clientKey(request("203.0.113.9", "10.1.1.1")), "203.0.113.9");
  assert.equal(clientKey(request("203.0.113.9", "10.2.2.2")), "203.0.113.9");
  assert.notEqual(clientKey(request("203.0.113.9", "10.1.1.1")), clientKey(request("203.0.113.8", "10.1.1.1")));
});

test("one IPv6 household is one visitor", () => {
  assert.equal(
    clientKey(request("2001:db8:1:2:aaaa::1", "10.1.1.1")),
    clientKey(request("2001:db8:1:2:bbbb::2", "10.1.1.1")),
  );
});

test("without a usable header the connection address is used", () => {
  for (const header of [undefined, "", "not an address", "203.0.113.9, 10.0.0.1"]) {
    assert.equal(clientKey(request(header, "10.1.1.1")), "10.1.1.1");
  }
  assert.equal(typeof clientKey(request(undefined, undefined)), "string");
});
