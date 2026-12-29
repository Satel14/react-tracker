// Preloaded into a spawned server: everything outside is a stand-in. Steam is
// slow and saving a row is slower. Windows has no SIGTERM, a message replaces it.
const { __setPool } = require("../../modules/db/pool");
const { answerPubg } = require("./pubg.cjs");

process.on("message", (name) => process.emit(name));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

__setPool({
  query: async (sql) => {
    if (sql.trim().startsWith("INSERT")) {
      await wait(1500);
      console.log("row saved");
    }
    return { rows: [] };
  },
  end: async () => console.log("pool ended"),
});

globalThis.fetch = async (url) => {
  if (new URL(url).hostname !== "steamcommunity.com") return answerPubg(url);
  await wait(700);
  return new Response("<profile><steamID64>76561198000000001</steamID64><customURL>neo</customURL></profile>");
};
