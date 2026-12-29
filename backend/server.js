const v8 = require("node:v8");
const express = require("express")
const bodyParser = require("body-parser");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const config = require("./config/serverConfig.js");
const { createCorsOptions } = require("./modules/corsConfig");

require("dotenv").config();
const routes = require("./routes");
const { warmRecentSearches, flushRecentSearches } = require("./modules/recentSearches");
const { warmRankPointHistory } = require("./modules/rankPointHistory");
const { getDbHealth } = require("./modules/db/health");
const { endPool } = require("./modules/db/pool");
const { getRuntimeStats } = require("./modules/runtimeStats");
const { getCacheSizes } = require("./modules/playerRank/state");
const { withClient } = require("./modules/playerRank/clientBudget");
const { clientKey } = require("./modules/clientKey");
const { logFailure } = require("./modules/logFailure");
const { isEmbedded } = require("./modules/crossSite");
const { closeGracefully } = require("./modules/gracefulShutdown");
const { egressBudget } = require("./modules/egressBudget");

const app = express();

// Two or three proxies stand in front, so req.ip is one of theirs. Limits are
// keyed on the visitor by modules/clientKey.js.
app.set("trust proxy", 1);

app.use(helmet());
app.use(cors(createCorsOptions(process.env.CORS_ORIGIN)));
// The longest honest body is a 5000-character bug report.
app.use(bodyParser.json({ limit: "32kb" }));

app.use(compression());

// Cheap liveness target for an uptime pinger: no upstream calls, and no query of
// its own against the database either -- `db` is what the last real query saw,
// remembered in modules/db/health.
//
// It is reported here because every Postgres-backed store answers a failure with
// an empty list, so an outage is invisible from the outside: on 2026-09-10 the
// Neon transfer allowance ran out and recent searches, the tier census and RP
// history were blank for days, each looking like "nothing collected yet".
// `runtime` and `caches` are counted in memory and reset with the process, which
// on this instance is several times a day. They are here for a person reading
// during real traffic or straight after an incident -- not for the six-hourly
// health watch, which wakes the instance with its own request and would only
// ever see a process seconds old with every count at zero. uptime is what makes
// them mean anything, so it stays alongside.
const mb = (bytes) => Math.round(bytes / 1024 / 1024);

app.get("/healthz", (_req, res) =>
  res.status(200).json({
    status: 200,
    uptime: Math.round(process.uptime()),
    node: process.versions.node,
    memory: {
      rssMb: mb(process.memoryUsage.rss()),
      heapUsedMb: mb(process.memoryUsage().heapUsed),
      heapLimitMb: mb(v8.getHeapStatistics().heap_size_limit),
    },
    db: getDbHealth(),
    runtime: getRuntimeStats(),
    caches: getCacheSizes(),
    egress: egressBudget.report(),
  })
);

// What another site's page makes a browser fetch often carries no Origin header,
// so the origin list does not see it. The share card is meant for other sites
// and has its own rules.
app.use("/api", (req, res, next) => {
  if (isEmbedded(req) && !req.path.endsWith("/card.png")) {
    return res.status(403).json({ status: 403, message: "Not available from another site" });
  }
  return next();
});

app.use("/api", egressBudget.limit);
app.use(["/api/player", "/api/leaderboard", "/api/seasons"], (req, _res, next) => withClient(clientKey(req), next));

routes(app);

app.use((_req, res) => res.status(404).json({ status: 404, message: "Not found" }));

// Everything this API returns is a { status, message } envelope, including its
// own failures. body-parser and the CORS check both run upstream of every
// handler, so a malformed body or a rejected origin never reaches one -- and
// with no error handler registered express answers those with its own HTML
// page, carrying a stack trace unless NODE_ENV happens to be production.
//
// Four parameters because that arity is how express tells an error handler from
// ordinary middleware. The message is ours rather than the thrower's: a parser
// saying where it gave up in our input is nobody's business but ours.
const MESSAGE_FOR = {
  400: "Malformed request body",
  403: "Origin not allowed",
  413: "Request body too large",
};

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const raw = Number(err?.status ?? err?.statusCode);
  const status = Number.isInteger(raw) && raw >= 400 && raw < 600 ? raw : 500;
  if (status < 500) console.log(`[HTTP] ${status} ${err?.message || err}`);
  else logFailure(`${req.method} ${req.path}`, err);
  res.status(status).json({ status, message: MESSAGE_FOR[status] || "Something went wrong" });
});

const server = app.listen(config.port, config.host, () => {
  console.log(`Listening on port ${config.port}`);
  warmRecentSearches();
  warmRankPointHistory();
});

// Longer than the proxy keeps a connection, so it never reuses one that this
// side has just closed.
server.keepAliveTimeout = 120 * 1000;
server.headersTimeout = 121 * 1000;

process.once("SIGTERM", () => {
  console.log("[HTTP] asked to stop, finishing what is running");
  closeGracefully({ server, cleanUp: () => flushRecentSearches().then(endPool) });
});
