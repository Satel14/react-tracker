const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { matchAnswer, ANSWER_BYTES, __clearAnswers, __answerStats } = require("./matchAnswers");

const sized = (bytes, label = "x") => ({ label, bytes: { byteLength: bytes } });
let builds;
const build = (value) => async () => { builds += 1; return value; };

beforeEach(() => {
  __clearAnswers();
  builds = 0;
});

test("a finished answer is kept and given again", async () => {
  const value = sized(1000);
  assert.equal(await matchAnswer("a", null, build(value)), value);
  assert.equal(await matchAnswer("a", null, build(sized(1))), value);
  assert.equal(builds, 1);
});

test("twenty identical requests are one build", async () => {
  let finish;
  const slow = () => { builds += 1; return new Promise((resolve) => { finish = resolve; }); };
  const all = Array.from({ length: 20 }, () => matchAnswer("a", null, slow));
  finish(sized(10, "one"));
  assert.deepEqual((await Promise.all(all)).map((v) => v.label), Array(20).fill("one"));
  assert.equal(builds, 1);
});

test("a failure reaches everybody who waited and is not kept", async () => {
  const fail = async () => { builds += 1; throw new Error("no"); };
  const both = await Promise.allSettled([matchAnswer("a", null, fail), matchAnswer("a", null, fail)]);
  assert.deepEqual(both.map((r) => r.reason?.message), ["no", "no"]);
  assert.equal(builds, 1);
  assert.equal((await matchAnswer("a", null, build(sized(1, "ok")))).label, "ok");
});

test("the size decides how many are kept, and the least used goes first", async () => {
  const third = Math.floor(ANSWER_BYTES / 3) + 1;
  for (const key of ["a", "b"]) await matchAnswer(key, null, build(sized(third)));
  await matchAnswer("a", null, build(sized(third)));
  await matchAnswer("c", null, build(sized(third)));
  assert.deepEqual(__answerStats().keys, ["a", "c"]);
  assert.equal(__answerStats().bytes, third * 2);
  assert.ok(ANSWER_BYTES >= 8 * 1024 * 1024 && ANSWER_BYTES <= 48 * 1024 * 1024, "of the 512 MB container");
});

test("an answer without a size counts too, so small ones cannot pile up", async () => {
  await matchAnswer("points", null, build({ drop: [] }));
  assert.ok(__answerStats().bytes >= 1024);
});

test("an answer larger than everything is given but not kept", async () => {
  await matchAnswer("small", null, build(sized(100)));
  const huge = sized(ANSWER_BYTES + 1);
  assert.equal(await matchAnswer("huge", null, build(huge)), huge);
  assert.deepEqual(__answerStats().keys, ["small"]);
});

test("whoever asks first counts as waiting from the start", async () => {
  let seen;
  await matchAnswer("a", null, async (stillWanted) => { seen = stillWanted(); return sized(1); });
  assert.equal(seen, true);
});

test("nothing is built for a visitor who has left already", async () => {
  await assert.rejects(matchAnswer("a", AbortSignal.abort(), build(sized(1))), (e) => e.abandoned === true);
  assert.equal(builds, 0);
});

test("a build knows whether anybody still waits for it", async () => {
  let wanted;
  let finish;
  const slow = (stillWanted) => { wanted = stillWanted; return new Promise((resolve) => { finish = resolve; }); };
  const [first, second] = [new AbortController(), new AbortController()];
  const answers = [matchAnswer("a", first.signal, slow), matchAnswer("a", second.signal, slow)];
  assert.equal(wanted(), true);
  first.abort();
  assert.equal(wanted(), true, "the second visitor is still here");
  second.abort();
  assert.equal(wanted(), false);

  answers.push(matchAnswer("a", null, slow));
  assert.equal(wanted(), true, "somebody new joined");
  finish(sized(1));
  await Promise.all(answers);
});
