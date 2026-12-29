const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createTelemetryReader } = require("./telemetryReader");

const ME = "account.me";
const wanted = { lobby: new Set(["LogKill", "LogStart"]), own: new Set(["LogItem"]), accountId: ME };

const type = (name, body) => ({ name, body });
const log = [
  type("LogDefinition", { MatchId: "match.bro.eu" }),
  type("LogStart", {
    characters: [{ character: { name: "Ґанок", accountId: ME } }, { character: { name: "名前", accountId: "ai.1" } }],
    blueZoneCustomOptions: '[{"phaseNum":0},{"_T":"LogKill","x":"}"}]',
  }),
  type("LogNoise", { a: [{ b: "},{" }, { b: "]" }] }),
  type("LogKill", { victim: { name: 'say "hi" \\', accountId: "ai.1" }, assists: [], none: null }),
  type("LogItem", { character: { accountId: ME }, item: { itemId: "x" } }),
  type("LogItem", { character: { accountId: "ai.1" }, item: { itemId: "y" } }),
  type("LogNoise", {}),
  type("LogKill", { victim: null, distance: -1.5 }),
];
const layouts = {
  "type first": log.map(({ name, body }) => ({ _T: name, ...body, _D: "2026" })),
  "type last": log.map(({ name, body }) => ({ ...body, _D: "2026", _T: name })),
  "type somewhere": log.map(({ name, body }) => ({ _D: "2026", _T: name, ...body })),
  "first, then last": log.map(({ name, body }, i) => (i < 4 ? { _T: name, ...body } : { ...body, _T: name })),
};
const expected = (events) =>
  events.filter((e) => wanted.lobby.has(e._T) || (wanted.own.has(e._T) && e.character.accountId === ME));

function read(text, chunkBytes, options = wanted, cutChars = undefined) {
  const reader = createTelemetryReader(options, cutChars);
  const bytes = Buffer.from(text);
  for (let i = 0; i < bytes.length; i += chunkBytes) reader.push(bytes.subarray(i, i + chunkBytes));
  return reader.end();
}

for (const [name, events] of Object.entries(layouts)) {
  test(`${name}: gives what parsing everything and filtering gives`, () => {
    for (const text of [JSON.stringify(events), JSON.stringify(events, null, 2), ` ${JSON.stringify(events)}\n`]) {
      for (const chunkBytes of [1, 7, 64, 1 << 20]) {
        assert.deepEqual(read(text, chunkBytes), expected(events));
        assert.deepEqual(read(text, chunkBytes, wanted, 1), expected(events), `cut after every ${chunkBytes} bytes`);
      }
    }
  });
}

test("a long file is cut as it arrives", () => {
  for (const events of [layouts["type first"], layouts["type last"]]) {
    const long = Array.from({ length: 3000 }, () => events).flat();
    const text = JSON.stringify(long);
    assert.ok(text.length > 1024 * 1024);
    assert.deepEqual(read(text, 16 * 1024), expected(long));
    assert.deepEqual(read(text, text.length), expected(long), "in one piece");
  }
});

test("a long file in any other layout is read too, one event at a time", () => {
  const filler = "x".repeat(2000);
  const kills = Array.from({ length: 4500 }, (_, n) => ({ _T: "LogKill", n, filler }));
  const nested = { _T: "LogStart", list: [{ a: 1 }, { _T: "LogNoise" }] };
  const files = {
    "spaces after the colons": JSON.stringify(kills).replaceAll('":', '": '),
    "a mark that is no border": JSON.stringify([nested, ...kills]),
    "type somewhere": JSON.stringify(kills.map(({ _T, ...rest }) => ({ first: 1, _T, ...rest }))),
  };
  for (const [name, text] of Object.entries(files)) {
    assert.ok(text.length > 8 * 1024 * 1024, "longer than the reader would hold");
    assert.equal(read(text, 64 * 1024).filter((e) => e.filler === filler).length, 4500, name);
  }
});

test("a damaged file is given up on before it fills the memory", () => {
  const reader = createTelemetryReader(wanted);
  const endless = Buffer.from("x".repeat(1024 * 1024));
  reader.push(Buffer.from('[{"_T":"LogKill","name":"'));
  assert.throws(() => { for (let i = 0; i < 40; i += 1) reader.push(endless); }, /impossible size/);
  assert.throws(() => createTelemetryReader(wanted).push(Buffer.from(`<html>${"x".repeat(300_000)}`)), /not a list/);
});

test("a mark that is no border does not lose anything", () => {
  const events = [{ _T: "LogKill", n: 1 }, { _T: "LogStart", nested: [{ a: 1 }, { _T: "LogNoise" }] }, { _T: "LogKill", n: 2 }];
  for (const cutChars of [1, 1000]) assert.deepEqual(read(JSON.stringify(events), 9, wanted, cutChars), events);
});

test("an event nobody asked for is never parsed", () => {
  const broken = '[{"_T":"LogKill","n":1},{"_T":"LogNoise","n":oops},{"_T":"LogKill","n":2}]';
  assert.deepEqual(read(broken, 10).map((e) => e.n), [1, 2]);
  assert.deepEqual(read(broken, 10, wanted, 1).map((e) => e.n), [1, 2]);
});

test("without a player nobody's own events are read", () => {
  const events = layouts["type first"];
  assert.deepEqual(read(JSON.stringify(events), 50, { ...wanted, accountId: null }), events.filter((e) => wanted.lobby.has(e._T)));
});

test("a file that is no list of events is an error, an empty list is not", () => {
  assert.deepEqual(read("[]", 1), []);
  for (const text of ["", "{}", '{"error":"x"}', "<html>", '[{"_T":"LogKill","n":1},{"_T":"LogKill"', '[{"_T":"LogKill","n":oops}]']) {
    assert.throws(() => read(text, 5), Error, text);
  }
});
