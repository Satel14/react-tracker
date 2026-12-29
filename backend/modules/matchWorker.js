const { parentPort } = require("node:worker_threads");
const { loadEvents, loadPointEvents } = require("./matchLoader");
const { parseReplayTelemetry, packReplay } = require("./getMatchReplay");
const { analyseTelemetry } = require("./getMatchAnalysis");
const { heatPoints } = require("./getMatchHeatmap");
const { rootCause } = require("./matchLog");

const whoIs = (focal) => ({ accountId: focal?.accountId ?? null, playerName: focal?.name ?? null });

const builders = {
  async replay({ match, focal }) {
    // The other tabs of the page come next, so this player's own events come along.
    const events = await loadEvents(match, focal?.accountId);
    return packReplay({ matchId: match.matchId, ...parseReplayTelemetry(events, { matchAttributes: match.attributes }) });
  },
  async analysis({ match, focal }) {
    const events = await loadEvents(match, focal?.accountId, { required: true });
    return { bytes: new TextEncoder().encode(JSON.stringify(analyseTelemetry(events, whoIs(focal)))) };
  },
  async points({ match, focal }) {
    return heatPoints(await loadPointEvents(match), match.attributes, whoIs(focal));
  },
};

const buildMatch = (task) => builders[task.kind](task);

// Errors cross the thread as plain fields, because a copied Error loses its status.
parentPort?.on("message", async (task) => {
  try {
    const result = await buildMatch(task);
    parentPort.postMessage({ result }, result.bytes ? [result.bytes.buffer] : []);
  } catch (error) {
    const { message, stack, status, unreachable } = error;
    parentPort.postMessage({ error: { message, stack, status, unreachable, cause: rootCause(error) } });
  }
});

module.exports = { buildMatch };
