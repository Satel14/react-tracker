// Preloaded into a spawned server. A developer's .env holds real keys, and a
// test must not reach PUBG or send mail with them.
globalThis.fetch = async (url) => {
  throw new Error(`offline: ${url}`);
};
