// Preloaded into server.js: prints where it would listen, and binds nothing.
require("node:net").Server.prototype.listen = function listen(port, host) {
  console.log(`listen ${JSON.stringify({ port: String(port), host: typeof host === "string" ? host : null })}`);
  process.exit(0);
};
