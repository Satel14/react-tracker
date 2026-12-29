const net = require("node:net");
const { ipKeyGenerator } = require("express-rate-limit");

// req.ip is one of the hosting proxies here. The edge puts the visitor's own
// address into cf-connecting-ip and refuses a request that arrives with one.
function clientKey(req) {
  const visitor = String(req.get("cf-connecting-ip") || "").trim();
  return ipKeyGenerator(net.isIP(visitor) ? visitor : req.ip || "unknown");
}

module.exports = { clientKey };
