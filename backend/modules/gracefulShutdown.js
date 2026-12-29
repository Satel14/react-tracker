// The host kills the process half a minute after asking it to stop.
const LIMIT_MS = 25 * 1000;

// Takes no new connections, lets running answers finish, cleans up and exits.
function closeGracefully({ server, cleanUp, limitMs = LIMIT_MS, exit = process.exit }) {
  setTimeout(() => {
    console.log("[HTTP] stopped before everything was finished");
    exit(0);
  }, limitMs).unref();

  // A connection kept open for later would hold the server for two minutes.
  const sweep = setInterval(() => server.closeIdleConnections(), 100);
  server.close(async () => {
    clearInterval(sweep);
    await cleanUp().catch((e) => console.log(`[HTTP] clean-up failed: ${e.message}`));
    exit(0);
  });
}

module.exports = { closeGracefully, LIMIT_MS };
