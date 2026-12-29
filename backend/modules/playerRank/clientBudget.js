const { AsyncLocalStorage } = require("node:async_hooks");
const { BoundedMap } = require("../boundedMap");

// The PUBG key allows 100 metered calls a minute for all visitors together. A
// new profile costs about ten, so this is six of them a minute from one address.
const CALLS_PER_CLIENT = 60;
const WINDOW_MS = 60 * 1000;

const currentClient = new AsyncLocalStorage();
const windows = new BoundedMap(5000);

const withClient = (key, run) => currentClient.run(key, run);

// Work that belongs to nobody in particular, such as the census, is not counted.
function spendCall() {
  const key = currentClient.getStore();
  if (!key) return true;

  const now = Date.now();
  let window = windows.get(key);
  if (!window || now - window.startedAt >= WINDOW_MS) {
    window = { startedAt: now, calls: 0 };
    windows.delete(key);
    windows.set(key, window);
  }
  if (window.calls >= CALLS_PER_CLIENT) return false;
  window.calls += 1;
  return true;
}

// A refusal that came out of a shared request may be about somebody else's share.
function isShareSpent() {
  const window = windows.get(currentClient.getStore());
  return Boolean(window) && window.calls >= CALLS_PER_CLIENT && Date.now() - window.startedAt < WINDOW_MS;
}

const __resetClientBudget = () => windows.clear();

module.exports = { CALLS_PER_CLIENT, withClient, spendCall, isShareSpent, __resetClientBudget };
