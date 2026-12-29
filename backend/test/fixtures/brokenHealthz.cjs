// Preloaded into a spawned server: a route fails in a way no handler expects.
require("./offline.cjs");
require("../../modules/runtimeStats").getRuntimeStats = () => { throw new Error("nobody expected this"); };
