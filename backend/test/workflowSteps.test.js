// Runs the shell of the scheduled workflows as Actions would: the literal `run`
// block under `bash -e`, with a real jq and with curl, git and sleep stubbed.
const { test, describe, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const REPO = path.join(__dirname, "..", "..");
const SNAPSHOT = "frontend/src/data/tierCensus.json";
const DAY_MS = 24 * 3600 * 1000;

// Every Actions runner has bash and jq. On Windows a plain "bash" may be WSL, and
// Git's bin/bash.exe puts its own curl before the stub, so there WORKFLOW_BASH
// has to name Git's usr/bin/bash.exe.
const BASH = process.env.WORKFLOW_BASH || (process.platform === "win32" ? "" : "bash");
const able = Boolean(BASH) && spawnSync(BASH, ["-c", "jq --version && date -u -d 2026-01-01"]).status === 0;
const skip = able || process.env.CI ? false : "needs bash, jq and GNU date";

const workflow = (name) => fs.readFileSync(path.join(REPO, ".github", "workflows", name), "utf8").replace(/\r/g, "");

const scriptOf = (file, step) => {
  const lines = workflow(file).split("\n");
  const named = lines.findIndex((line) => line.trim() === `- name: ${step}`);
  assert.ok(named >= 0, `${file} has no step "${step}"`);
  const start = lines.findIndex((line, i) => i > named && /^\s*run: \|$/.test(line));
  const indent = lines[start].search(/\S/) + 2;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && line.search(/\S/) < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
};

// Answers by path, the last one repeating. Exits the way curl does: 28 for no
// answer, 22 for an HTTP error under -f.
const CURL = `#!/usr/bin/env bash
headers=""; url=""; fail=""
while [ $# -gt 0 ]; do
  case "$1" in
    -D) headers="$2"; shift 2 ;;
    -m|-X|-H|-o) shift 2 ;;
    -*f*) fail=1; shift ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
echo "$url" >> "$STUBS/asked"
key=$(printf '%s' "$url" | sed -E 's#^https?://[^/]+##; s#[?].*##; s#[^A-Za-z0-9]+#_#g')
n=$(( $(cat "$STUBS/$key.count" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$STUBS/$key.count"
while [ "$n" -gt 1 ] && [ ! -f "$STUBS/$key.$n.code" ]; do n=$((n - 1)); done
[ -f "$STUBS/$key.$n.code" ] || exit 28
code=$(cat "$STUBS/$key.$n.code")
[ "$code" = "0" ] && exit 28
[ -n "$headers" ] && cat "$STUBS/$key.$n.headers" > "$headers"
[ -n "$fail" ] && [ "$code" -ge 400 ] && exit 22
cat "$STUBS/$key.$n.body"
`;
const GIT = `#!/usr/bin/env bash
echo "$*" >> "$STUBS/git"
[ "$1" = "log" ] && cat "$STUBS/git-log" 2>/dev/null
exit 0
`;
const SLEEP = `#!/usr/bin/env bash
echo "$1" >> "$STUBS/slept"
`;

const rooms = [];
after(() => rooms.forEach((room) => fs.rmSync(room, { recursive: true, force: true })));

const runStep = (file, step, { answers = {}, env = {}, files = {}, gitLog = "" } = {}) => {
  const room = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-"));
  rooms.push(room);
  const stubs = path.join(room, "stubs");
  const work = path.join(room, "work");
  fs.mkdirSync(stubs);
  fs.mkdirSync(work);
  for (const [name, body] of Object.entries({ curl: CURL, git: GIT, sleep: SLEEP })) {
    fs.writeFileSync(path.join(stubs, name), body, { mode: 0o755 });
  }
  for (const [url, list] of Object.entries(answers)) {
    [list].flat().forEach((answer, i) => {
      const { code = 200, body = "", cache = "public, max-age=3600" } = answer;
      const at = path.join(stubs, `${url.replace(/[^A-Za-z0-9]+/g, "_")}.${i + 1}`);
      fs.writeFileSync(`${at}.code`, String(code));
      fs.writeFileSync(`${at}.headers`, `HTTP/2 ${code}\r\ncache-control: ${cache}\r\n\r\n`);
      fs.writeFileSync(`${at}.body`, typeof body === "string" ? body : JSON.stringify(body));
    });
  }
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    fs.writeFileSync(path.join(work, name), body);
  }
  fs.writeFileSync(path.join(stubs, "git-log"), gitLog);
  const script = path.join(room, "step.sh");
  fs.writeFileSync(script, scriptOf(file, step));
  const output = path.join(room, "output");
  fs.writeFileSync(output, "");

  const slashed = (value) => value.replace(/\\/g, "/");
  const run = spawnSync(BASH, ["-e", slashed(script)], {
    cwd: work,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      PATH: `${stubs}${path.delimiter}${process.env.PATH}`,
      STUBS: slashed(stubs),
      RUNNER_TEMP: slashed(room),
      GITHUB_OUTPUT: slashed(output),
      GITHUB_REF_NAME: "main",
      API: "https://api.example",
      SNAPSHOT,
      ...env,
    },
  });
  const lines = (name) => {
    const at = path.join(stubs, name);
    return fs.existsSync(at) ? fs.readFileSync(at, "utf8").trim().split("\n") : [];
  };
  return {
    code: run.status,
    log: run.stdout + run.stderr,
    outputs: Object.fromEntries(fs.readFileSync(output, "utf8").trim().split("\n").filter(Boolean).map((line) => line.split(/=(.*)/s))),
    asked: lines("asked"),
    slept: lines("slept"),
    git: lines("git"),
    read: (name) => fs.readFileSync(path.join(work, name), "utf8"),
  };
};

const daysAgo = (days) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);

describe("the nightly job judges what the run reported", { skip }, () => {
  const judge = (result, state = "done") =>
    runStep("tier-census.yml", "Ask the API to collect the oldest missing day", {
      env: { CENSUS_TOKEN: "t" },
      answers: {
        "/healthz": {},
        "/api/census/run": { body: { status: 200, data: { started: true, runId: "run-1" } } },
        "/api/census/status": [
          { body: { status: 200, data: { state: "running", progress: {} } } },
          { body: { status: 200, data: { state, progress: {}, result } } },
        ],
      },
    });
  const result = (over = {}) => ({
    windowDate: daysAgo(2), seasonId: "division.bro.official.pc-2018-44", rankedMatches: 126, lobbies: 126,
    stored: 1880, finished: true, skipped: false, refused: false, aborted: false, ...over,
  });

  test("a finished day passes and names itself for the next steps", () => {
    const run = judge(result());
    assert.equal(run.code, 0, run.log);
    assert.doesNotMatch(run.log, /::(error|warning)::/);
    assert.deepEqual(run.outputs, { window: daysAgo(2), season: "division.bro.official.pc-2018-44" });
  });

  test("a day cut short is a warning while the next run can go on with it", () => {
    const run = judge(result({ finished: false, lobbies: 67, stored: 1000 }));
    assert.equal(run.code, 0, run.log);
    assert.match(run.log, /::warning::.*not finished/);
    assert.equal(run.outputs.window, daysAgo(2));
  });

  test("a day cut short on its last day in reach fails the job", () => {
    const run = judge(result({ windowDate: daysAgo(4), finished: false, lobbies: 67, stored: 1000 }));
    assert.equal(run.code, 1);
    assert.match(run.log, /::error::.*last day/);
  });

  test("no rows and no finished day is a failure", () => {
    const run = judge(result({ finished: false, lobbies: 0, stored: 0 }));
    assert.equal(run.code, 1);
    assert.match(run.log, /::error::the run stored no rows/);
  });

  // The last lobby of a resumed day may hold only players already stored.
  test("a finished day that added no row is not a failure", () => {
    assert.equal(judge(result({ stored: 0 })).code, 0);
  });

  test("a day with nothing left to read passes and hands nothing on", () => {
    const run = judge(result({ skipped: true, stored: 0, lobbies: 0, skipReason: "nothing in reach is left to collect" }));
    assert.equal(run.code, 0, run.log);
    assert.match(run.log, /::notice::.*nothing in reach is left/);
    assert.deepEqual(run.outputs, {});
  });

  test("a refused day fails the job and says where the date is", () => {
    const run = judge(result({ skipped: true, refused: true, stored: 0, finished: false, skipReason: "most of its players have no tier" }));
    assert.equal(run.code, 1);
    assert.match(run.log, /::error::.*no tier.*season-dates\.json/);
  });

  // The workflow and the API deploy separately.
  test("an API that does not report the new fields yet is judged as before", () => {
    const { windowDate, rankedMatches, stored } = result();
    const run = judge({ windowDate, rankedMatches, stored, aborted: false, skipped: false });
    assert.equal(run.code, 0, run.log);
    assert.doesNotMatch(run.log, /::(error|warning)::/);
    assert.equal(judge({ windowDate, rankedMatches, stored: 0, aborted: false, skipped: false }).code, 1);
  });

  test("a run that vanished with its process fails the job", () => {
    const run = judge(undefined, "idle");
    assert.equal(run.code, 1);
    assert.match(run.log, /ended in state 'idle'/);
  });
});

describe("the nightly job commits only a reading the API stands behind", { skip }, () => {
  const held = JSON.parse(fs.readFileSync(path.join(REPO, SNAPSHOT), "utf8"));
  const season = (number) => `division.bro.official.pc-2018-${number}`;
  const reading = (over = {}) => {
    const { capturedAt, ...data } = held;
    return { status: 200, data: { ...data, seasonId: season(44), seasonDay: 52, metricWindows: 7, ...over } };
  };
  const commit = (answers, heldSeason = 44) =>
    runStep("tier-census.yml", "Commit the reading the page renders", {
      answers: { "/api/census/distribution": answers },
      files: {
        [SNAPSHOT]: JSON.stringify({ ...held, seasonId: season(heldSeason) }),
        "frontend/src/helpers/articleSeason.js": 'export const ARTICLE_SEASON = "44";\n',
      },
    });
  const committed = (run) => run.git.some((line) => line.startsWith("push "));

  test("a settled reading is committed, with the season's age in it", () => {
    const run = commit({ body: reading({ accounts: 15000 }) });
    assert.equal(run.code, 0, run.log);
    assert.equal(run.outputs.committed, "true");
    assert.ok(committed(run));
    const file = JSON.parse(run.read(SNAPSHOT));
    assert.equal(file.accounts, 15000);
    assert.equal(file.seasonDay, 52);
    assert.equal(file.metricWindows, undefined);
  });

  test("a reading marked as temporary is asked for again a minute later", () => {
    const run = commit([
      { body: reading({ accounts: 15000, rpPercentiles: null }), cache: "no-store" },
      { body: reading({ accounts: 15000 }) },
    ]);
    assert.equal(run.code, 0, run.log);
    assert.deepEqual(run.slept, ["70"]);
    assert.equal(JSON.parse(run.read(SNAPSHOT)).rpPercentiles.length, 101);
    assert.ok(committed(run));
  });

  test("a reading that stays temporary leaves the committed one alone", () => {
    const run = commit({ body: reading({ accounts: 1, benchmarks: null }), cache: "no-store" });
    assert.equal(run.code, 0, run.log);
    assert.equal(run.asked.length, 3);
    assert.match(run.log, /::warning::.*keeping the committed one/);
    assert.equal(committed(run), false);
    assert.equal(run.outputs.committed, undefined);
    assert.equal(JSON.parse(run.read(SNAPSHOT)).accounts, held.accounts);
  });

  test("an error page counts as no answer", () => {
    const run = commit([{ code: 502, body: "<html>Bad Gateway</html>" }, { body: reading({ accounts: 15000 }) }]);
    assert.equal(run.code, 0, run.log);
    assert.ok(committed(run));
  });

  test("the page never goes back to an earlier season", () => {
    const run = commit({ body: reading({ current: false }) }, 45);
    assert.equal(run.code, 0, run.log);
    assert.match(run.log, /::warning::.*season 44.*season 45/);
    assert.equal(committed(run), false);
  });

  test("a later season still replaces the one on the page", () => {
    const run = commit({ body: reading({ seasonId: season(45), seasonDay: 3 }) });
    assert.equal(run.code, 0, run.log);
    assert.ok(committed(run));
    assert.match(run.log, /::warning::.*season 45.*copy is written about season 44/);
  });

  test("an unchanged reading makes no commit", () => {
    const first = commit({ body: reading() });
    const run = runStep("tier-census.yml", "Commit the reading the page renders", {
      answers: { "/api/census/distribution": { body: reading() } },
      files: { [SNAPSHOT]: first.read(SNAPSHOT) },
    });
    assert.equal(run.code, 0, run.log);
    assert.match(run.log, /has not changed/);
    assert.equal(committed(run), false);
  });
});

describe("the nightly job keeps a copy of the day", { skip }, () => {
  const save = (answer) =>
    runStep("tier-census.yml", "Save the day as tier counts per lobby", {
      env: { CENSUS_TOKEN: "t", WINDOW: "2026-12-27", SEASON: "division.bro.official.pc-2018-44" },
      answers: { "/api/census/lobbies": answer },
    });

  test("the file holds the day it was asked for", () => {
    const run = save({ body: { status: 200, data: { windowDate: "2026-12-27", lobbies: [{ gold: 9, silver: 6 }] } } });
    assert.equal(run.code, 0, run.log);
    assert.match(run.asked[0], /day=2026-12-27&season=division\.bro\.official\.pc-2018-44$/);
    const file = JSON.parse(fs.readFileSync(run.outputs.file, "utf8"));
    assert.deepEqual(file, { windowDate: "2026-12-27", lobbies: [{ gold: 9, silver: 6 }] });
  });

  test("no copy is a warning, not an empty file", () => {
    for (const answer of [{ code: 404, body: { status: 404 } }, { body: { status: 200, data: { lobbies: [] } } }]) {
      const run = save(answer);
      assert.equal(run.code, 0, run.log);
      assert.match(run.log, /::warning::/);
      assert.equal(run.outputs.file, undefined);
    }
  });
});

// Read as text: there is no YAML parser among the dependencies.
describe("the shape of the census workflow", () => {
  const text = workflow("tier-census.yml");
  const jobs = Object.fromEntries(
    text.split(/^jobs:\n/m)[1].split(/^(?= {2}[a-z]+:\n)/m).filter((job) => /^ {2}[a-z]+:\n/.test(job)).map((job) => [job.match(/[a-z]+/)[0], job]),
  );

  test("a missed or broken run gets a second chance the same day", () => {
    assert.equal(text.match(/^ {4}- cron: /gm).length, 2);
  });

  // Hundreds of packages from npm, unattended, every day.
  test("npm never runs in a job that can push to main", () => {
    const withNpm = Object.entries(jobs).filter(([, job]) => /^\s+npm /m.test(job));
    assert.deepEqual(withNpm.map(([name]) => name), ["prove"]);
    for (const [, job] of withNpm) {
      assert.match(job, /permissions:\n\s+contents: read\n/);
      assert.match(job, /persist-credentials: false/);
      assert.doesNotMatch(job, /contents: write|secrets\./);
    }
  });
});
