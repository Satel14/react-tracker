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
    -H) echo "$2" >> "$STUBS/sent"; shift 2 ;;
    -m|-X|-o) shift 2 ;;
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
echo "$*" >> "$STUBS/git-calls"
case "$*" in
  log*--until=*) cat "$STUBS/git-merged" 2>/dev/null ;;
  log*) cat "$STUBS/git-log" 2>/dev/null ;;
esac
exit 0
`;
const SLEEP = `#!/usr/bin/env bash
echo "$1" >> "$STUBS/slept"
`;

const rooms = [];
after(() => rooms.forEach((room) => fs.rmSync(room, { recursive: true, force: true })));

const runStep = (file, step, { answers = {}, env = {}, files = {}, temp = {}, gitLog = "", gitMerged = "" } = {}) => {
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
  for (const [name, body] of Object.entries(temp)) fs.writeFileSync(path.join(room, name), body);
  fs.writeFileSync(path.join(stubs, "git-log"), gitLog);
  fs.writeFileSync(path.join(stubs, "git-merged"), gitMerged);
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
    sent: lines("sent"),
    slept: lines("slept"),
    git: lines("git-calls"),
    read: (name) => fs.readFileSync(path.join(work, name), "utf8"),
    kept: (name) => fs.readFileSync(path.join(room, name), "utf8"),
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

  test("a run without a sample is a failure that names the day", () => {
    const run = judge(result({ windowDate: null, stored: 0, finished: false, skipReason: "PUBG did not serve the sample of 2026-12-25" }));
    assert.equal(run.code, 1);
    assert.match(run.log, /::error::.*PUBG did not serve the sample of 2026-12-25/);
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

  // A wrong date is one cause and PUBG sending no ranks is the other. The day
  // stays closed either way, so the message has to say how to open it.
  test("a refused day fails the job and names both causes and what to do", () => {
    const run = judge(result({ skipped: true, refused: true, stored: 0, finished: false, skipReason: "most of its players have no tier" }));
    assert.equal(run.code, 1);
    assert.match(run.log, /::error::.*no tier.*season-dates\.json/);
    assert.ok(run.log.includes(`DELETE FROM tier_census_days WHERE refused AND window_date = '${daysAgo(2)}';`), run.log);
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
  const season = (number) => `division.bro.official.pc-2018-${number}`;
  // Not the snapshot in the repository: that one changes every night.
  const held = {
    current: true, shard: "steam", days: 7, accounts: 14490, matches: 982, windows: 7,
    firstDate: "2026-12-20", lastDate: "2026-12-26", perMatch: 15,
    rpPercentiles: Array.from({ length: 101 }, (_, i) => 5000 - i * 40),
    lobbyMix: [{ tier: "gold", lobbies: 900, publishable: true, mix: [{ tier: "gold", count: 9, share: 1, low: 0.9, high: 1 }] }],
    benchmarks: [{ tier: "gold", accounts: 4718, publishable: true, metrics: { damage: { mean: 151, p50: 98, n: 4718 } } }],
    tiers: [{ tier: "gold", count: 4718, share: 0.33, low: 0.31, high: 0.34, n: 14490, effectiveN: 2400, designEffect: 6, publishable: true }],
  };
  const reading = (over = {}) => ({
    status: 200,
    data: { ...held, seasonId: season(44), seasonDay: 52, missingDays: [], metricWindows: 7, ...over },
  });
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
    assert.deepEqual(file.missingDays, []);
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
    assert.deepEqual(run.sent, ["Authorization: Bearer t"]);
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

const secondsAgo = (seconds) => Math.floor(Date.now() / 1000) - seconds;
const HOUR = 3600;

describe("the health watch reads /healthz", { skip }, () => {
  const watch = (answer) =>
    runStep("healthz-watch.yml", "Read /healthz and judge the database", { answers: { "/healthz": answer } });
  const failing = (error) => ({ body: { status: 200, uptime: 900, db: { status: "failing", scope: "census", error, at: "2026-12-28T10:00:00Z" } } });

  test("an answering database passes", () => {
    const run = watch({ body: { status: 200, uptime: 900, db: { status: "ok", scope: "census", at: "2026-12-28T10:00:00Z" } } });
    assert.equal(run.code, 0, run.log);
    assert.doesNotMatch(run.log, /::/);
  });

  test("the answer is kept for the next step, a bad one too", () => {
    const health = { uptime: 900, memory: { heapUsedMb: 240, heapLimitMb: 259 }, db: { status: "failing", error: "timeout" } };
    const run = watch({ body: health });
    assert.equal(run.code, 1);
    assert.deepEqual(JSON.parse(run.kept("healthz.json")), health);
  });

  // It used to end the retries and report "an old build".
  test("an error page from the proxy is a failed attempt, not an answer", () => {
    const run = watch([{ code: 502, body: "<html>Bad Gateway</html>" }, { body: { db: { status: "ok" } } }]);
    assert.equal(run.code, 0, run.log);
    assert.equal(run.asked.length, 2);

    const down = watch({ code: 503, body: "<html>Service Unavailable</html>" });
    assert.equal(down.code, 1);
    assert.match(down.log, /did not answer at all/);
  });

  test("a spent Neon allowance is named, in the short code and in Postgres's words", () => {
    for (const error of [
      "quota",
      "Your project has exceeded the data transfer quota.",
      "Your account or project has exceeded the compute time quota.",
    ]) {
      const run = watch(failing(error));
      assert.equal(run.code, 1);
      assert.match(run.log, /::error::.*Neon allowance/, error);
    }
    const run = watch(failing("timeout"));
    assert.equal(run.code, 1);
    assert.doesNotMatch(run.log, /Neon allowance/);
  });
});

describe("the health watch looks for a restart and a full heap", { skip }, () => {
  const look = (health, mergedHoursAgo, gitMerged) =>
    runStep("healthz-watch.yml", "Look for a restart nobody deployed and a heap near its limit", {
      temp: health ? { "healthz.json": JSON.stringify(health) } : {},
      gitLog: mergedHoursAgo === undefined ? "" : `${secondsAgo(mergedHoursAgo * HOUR)}\n`,
      gitMerged,
    });

  test("a process much younger than the newest backend merge is a warning", () => {
    const run = look({ uptime: 2 * HOUR }, 72);
    assert.equal(run.code, 0, run.log);
    assert.match(run.log, /::warning::the API restarted at \d{4}-\d{2}-\d{2}T/);
  });

  test("a process that came up with the merge is not", () => {
    const run = look({ uptime: 72 * HOUR - 300 }, 72);
    assert.equal(run.code, 0, run.log);
    assert.doesNotMatch(run.log, /::/);
  });

  // Seen on 29 December: a frontend branch that had taken main in.
  test("a process that came up with a merge of something else is not", () => {
    const run = look({ uptime: 2 * HOUR }, 72, "a010d1a\n");
    assert.equal(run.code, 0, run.log);
    assert.doesNotMatch(run.log, /::/);
    const started = secondsAgo(2 * HOUR);
    const [, since, until] = /--since=@(\d+) --until=@(\d+)/.exec(run.git[1]).map(Number);
    assert.ok(Math.abs(until - started) < 60 && until - since === 900, run.git[1]);
    assert.match(run.git[1], /--first-parent --invert-grep --grep=\^chore\(census\)/);
  });

  // The branch commit is older than the merge that deployed it.
  test("asks git when the change reached main, not when it was written", () => {
    assert.match(look({ uptime: 60 }, 1).git[0], /--first-parent.*-- backend$/);
  });

  test("a heap above four fifths of its limit is a warning", () => {
    const full = look({ memory: { rssMb: 420, heapUsedMb: 221, heapLimitMb: 259 }, node: "v24.14.1" });
    assert.equal(full.code, 0, full.log);
    assert.match(full.log, /::warning::the heap is at 85% of its limit/);
    assert.doesNotMatch(look({ memory: { heapUsedMb: 150, heapLimitMb: 259 } }).log, /::/);
  });

  test("an answer without these fields, or no answer, is no alarm", () => {
    for (const health of [{ status: 200 }, { uptime: null, memory: null }, { memory: { heapUsedMb: 100 } }, null]) {
      const run = look(health, 72);
      assert.equal(run.code, 0, run.log);
      assert.doesNotMatch(run.log, /::/);
    }
  });
});

describe("the health watch looks at the pages that fail quietly", { skip }, () => {
  const SEASON = "division.bro.official.pc-2018-44";
  const live = (over = {}) => ({
    body: { status: 200, data: { playersOnline: { value: 412345 }, season: { id: SEASON, startDate: `${daysAgo(30)}T08:30:00.000Z` }, ...over } },
  });
  const board = (entries, message) => ({ body: message ? { status: 200, message } : { status: 200, data: { entries } } });
  const look = (lives, boards = board([{ rank: 1 }])) =>
    runStep("healthz-watch.yml", "Look at the live data and one leaderboard", {
      answers: { "/api/player/live": lives, "/api/leaderboard/pc-eu/squad-fpp": boards },
    });
  const boardsAsked = (run) => run.asked.filter((url) => url.includes("/leaderboard/"));

  test("numbers on both pages pass for two metered calls", () => {
    const run = look(live());
    assert.equal(run.code, 0, run.log);
    assert.doesNotMatch(run.log, /::/);
    // Named, the season costs the API no call of its own.
    assert.deepEqual(run.asked.map((url) => url.replace("https://api.example", "")), [
      "/api/player/live", `/api/leaderboard/pc-eu/squad-fpp?season=${SEASON}`,
    ]);
  });

  test("a number missing twice in ten minutes fails, and spends no third call", () => {
    const noPlayers = look(live({ playersOnline: { value: null } }));
    assert.equal(noPlayers.code, 1);
    assert.match(noPlayers.log, /::error::.*player count/);
    assert.deepEqual(noPlayers.slept, ["600"]);
    assert.equal(noPlayers.asked.length, 2);
    assert.deepEqual(boardsAsked(noPlayers), []);

    const noSeason = look(live({ season: { id: null } }));
    assert.equal(noSeason.code, 1);
    assert.match(noSeason.log, /::error::.*no season/);
  });

  test("a number back on the second look is nobody's mail", () => {
    const run = look([live({ playersOnline: { value: null } }), live()]);
    assert.equal(run.code, 0, run.log);
    assert.equal(run.asked.length, 2);
  });

  test("an API that is starting is asked again before that counts as a look", () => {
    const run = look([{ code: 502, body: "<html>Bad Gateway</html>" }, live()]);
    assert.equal(run.code, 0, run.log);
    assert.deepEqual(run.slept, ["20"]);
    assert.equal(boardsAsked(run).length, 1);
  });

  // Asked every six hours, the API always has a copy to show while PUBG refuses.
  test("an old copy of the leaderboard is a warning once and a failure when it goes on", () => {
    const copy = (hours, over = {}) => ({ body: { status: 200, data: { entries: [{ rank: 1 }], fetchedAt: Date.now() - hours * HOUR * 1000, stale: true, ...over } } });
    const once = look(live(), copy(6.2));
    assert.equal(once.code, 0, once.log);
    assert.match(once.log, /::warning::PUBG refused the leaderboard; the page shows a copy 6 hour/);

    const still = look(live(), copy(12.3));
    assert.equal(still.code, 1, still.log);
    assert.match(still.log, /::error::PUBG has refused the leaderboard for 12 hours/);

    assert.doesNotMatch(look(live(), copy(1.5, { stale: undefined })).log, /::/);
    assert.equal(look(live(), copy(0, { fetchedAt: undefined })).code, 0, "a copy without its time is no alarm");
  });

  test("an empty leaderboard fails in mid-season and only then", () => {
    const empty = look(live(), board([]));
    assert.equal(empty.code, 1);
    assert.match(empty.log, /::error::the leaderboard came back empty/);
    const refused = look(live(), board(null, "API Key Invalid"));
    assert.equal(refused.code, 1);
    assert.match(refused.log, /API Key Invalid/);

    for (const startDate of [`${daysAgo(2)}T08:30:00.000Z`, null]) {
      const young = look(live({ season: { id: SEASON, startDate } }), board([]));
      assert.equal(young.code, 0, young.log);
      assert.match(young.log, /::warning::/);
    }
  });
});

describe("the health watch reads the committed census", { skip }, () => {
  const judge = (over = {}) =>
    runStep("healthz-watch.yml", "Judge how old the committed census reading is", {
      files: {
        [SNAPSHOT]: JSON.stringify({
          seasonId: "division.bro.official.pc-2018-44", current: true, windows: 7, days: 7,
          firstDate: daysAgo(8), lastDate: daysAgo(2), missingDays: [], ...over,
        }),
      },
    });

  test("a whole week up to two or three days ago is normal", () => {
    for (const age of [2, 3]) {
      const run = judge({ lastDate: daysAgo(age), firstDate: daysAgo(age + 6) });
      assert.equal(run.code, 0, run.log);
      assert.doesNotMatch(run.log, /::/);
    }
  });

  test("a missing day fails while a run by hand can still bring it back", () => {
    const run = judge({ windows: 6, missingDays: [daysAgo(4)] });
    assert.equal(run.code, 1);
    assert.match(run.log, new RegExp(`::error::${daysAgo(4)} is missing.*Run the Tier census workflow.*refused`));
  });

  test("a day nobody can fetch any more is only a warning", () => {
    const lost = judge({ windows: 6, missingDays: [daysAgo(6)] });
    assert.equal(lost.code, 0, lost.log);
    assert.match(lost.log, new RegExp(`::warning::${daysAgo(6)} is missing.*for good`));

    const finished = judge({ windows: 6, missingDays: [daysAgo(4)], current: false });
    assert.equal(finished.code, 0, finished.log);
  });

  // The reading in the repository today was written before the field.
  test("a reading that cannot name its gap is counted instead", () => {
    for (const missingDays of [undefined, null]) {
      const run = judge({ windows: 6, missingDays });
      assert.equal(run.code, 0, run.log);
      assert.match(run.log, /::warning::1 day\(s\) between/);
      assert.doesNotMatch(judge({ missingDays }).log, /::/);
    }
  });

  test("no new day for five days fails while the next one can still be had", () => {
    assert.match(judge({ lastDate: daysAgo(4), firstDate: daysAgo(10) }).log, /::warning::.*has not collected/);
    const run = judge({ lastDate: daysAgo(5), firstDate: daysAgo(11) });
    assert.equal(run.code, 1);
    assert.match(run.log, /::error::the census has collected nothing/);
  });

  // The page keeps the finished season until the new one has three days, and all
  // that time its newest day only gets older.
  test("the switch to a new season is no alarm", () => {
    const run = judge({ current: false, lastDate: daysAgo(7), firstDate: daysAgo(13) });
    assert.equal(run.code, 0, run.log);
    assert.doesNotMatch(run.log, /::/);
    assert.equal(judge({ current: false, lastDate: daysAgo(9), firstDate: daysAgo(15) }).code, 1);
  });
});

describe("the health watch reads the season dates", { skip }, () => {
  const look = (...ends) =>
    runStep("healthz-watch.yml", "Warn when no season is recorded after the current one", {
      files: {
        "backend/json/season-dates.json": JSON.stringify({
          seasons: Object.fromEntries(ends.map((days, i) => [
            `division.bro.official.pc-2018-${43 + i}`,
            { startDate: "2026-01-01T00:00:00Z", endDate: days === null ? null : `${daysAgo(-days)}T00:00:00Z` },
          ])),
        }),
      },
    });

  test("warns in the last week of the last season it knows, and after it", () => {
    for (const days of [5, 0, -3]) {
      const run = look(-60, days);
      assert.equal(run.code, 0, run.log);
      assert.match(run.log, /::warning::Season 44 .*no season after it/);
    }
  });

  test("says nothing while the end is far off or the next season is there", () => {
    assert.doesNotMatch(look(-60, 20).log, /::/);
    assert.doesNotMatch(look(-60, 5, 60).log, /::/);
  });

  // Its start is announced before anybody can read its end.
  test("a next season without an end is not enough for the countdown", () => {
    assert.match(look(-60, 5, null).log, /::warning::Season 44/);
  });

  test("reads the file as it is", () => {
    const run = runStep("healthz-watch.yml", "Warn when no season is recorded after the current one", {
      files: { "backend/json/season-dates.json": fs.readFileSync(path.join(REPO, "backend/json/season-dates.json"), "utf8") },
    });
    assert.equal(run.code, 0, run.log);
    assert.match(run.log, /Season \d+ is the last one/);
  });
});

describe("the domain watch asks the registry", { skip }, () => {
  const registry = "/top/domain/pubgtracker.top";
  const record = (...days) => ({
    body: { events: [{ eventAction: "registration", eventDate: `${daysAgo(300)}T22:41:01.0Z` }, ...days.map((left) => ({ eventAction: "expiration", eventDate: `${daysAgo(-left)}T22:41:01.0Z` }))] },
  });
  const look = (...answers) => runStep("domain-watch.yml", "Ask the registry when the domain runs out", { answers: { [registry]: answers } });

  test("says nothing while there is time", () => {
    const run = look(record(50));
    assert.equal(run.code, 0, run.log);
    assert.match(run.log, new RegExp(`paid until ${daysAgo(-50)}`));
    assert.doesNotMatch(run.log, /::/);
  });

  test("fails in the last weeks, and after the last day", () => {
    for (const days of [30, 0, -2]) {
      const run = look(record(days));
      assert.equal(run.code, 1, run.log);
      assert.match(run.log, /::error::pubgtracker\.top runs out on/);
    }
  });

  test("takes a second answer for the first", () => {
    const run = look({ code: 0 }, record(30));
    assert.equal(run.code, 1, run.log);
    assert.equal(run.asked.length, 2);
  });

  test("a registry that is silent, broken or tells no date is no alarm", () => {
    for (const answer of [{ code: 0 }, { code: 404, body: "gone" }, { body: "<html></html>" }, { body: {} }, record()]) {
      const run = look(answer);
      assert.equal(run.code, 0, run.log);
      assert.match(run.log, /::warning::the registry did not say/);
      assert.equal(run.asked.length, 3);
    }
  });
});

// Read as text: there is no YAML parser among the dependencies.
const jobsOf = (file) => Object.fromEntries(
  workflow(file).split(/^jobs:\n/m)[1].split(/^(?= {2}[a-z]+:\n)/m).filter((job) => /^ {2}[a-z]+:\n/.test(job)).map((job) => [job.match(/[a-z]+/)[0], job]),
);
const stepsOf = (job) => job.split(/^(?= {6}- )/m).slice(1);
const all = (text, pattern) => [...text.matchAll(pattern)].map(([, ...found]) => found);

// Actions gives an empty string for a name nobody sets, so a link that breaks
// here is no error anywhere: a check, a backup or a whole job just stops running.
describe("the parts of the workflows hold together", () => {
  const every = ["tier-census.yml", "healthz-watch.yml"].flatMap((file) =>
    Object.values(jobsOf(file)).flatMap((job) => stepsOf(job).map((step) => ({ file, job, step }))));

  test("an output that is read is written by the step it names", () => {
    const read = Object.values(jobsOf("tier-census.yml")).flatMap((job) =>
      all(job, /steps\.(\w+)\.outputs\.(\w+)/g).map(([id, name]) => ({ job, id, name })));
    assert.ok(read.length > 0);
    for (const { job, id, name } of read) {
      const step = stepsOf(job).find((candidate) => candidate.includes(`\n        id: ${id}\n`));
      assert.ok(step?.includes(`echo "${name}=`), `steps.${id}.outputs.${name}`);
    }
  });

  test("a variable that a script uses is given to it", () => {
    for (const { file, job, step } of every) {
      const given = [...all(job, /^ {6}([A-Z_]+): /gm), ...all(step, /^ {10}([A-Z_]+): /gm)].flat();
      for (const [name] of all(step, /\$\{?([A-Z_]{2,})/g)) {
        assert.ok(given.includes(name) || /^(GITHUB|RUNNER)_/.test(name), `${file}: ${name}`);
      }
    }
  });

  test("a failed check in the health watch does not hide the ones after it", () => {
    const { check, census } = jobsOf("healthz-watch.yml");
    for (const step of [...stepsOf(check).slice(1), ...stepsOf(census).slice(2)]) {
      assert.match(step, /^ {8}if: always\(\)$/m);
    }
  });

  // In a shallow clone git names the one commit it has, whatever that touched.
  test("the restart check has the whole history to ask", () => {
    assert.match(jobsOf("healthz-watch.yml").check, /uses: actions\/checkout@.*\n(?: {8}.*\n)* {10}fetch-depth: 0\n/);
  });
});

test("the domain watch has no rights at all", () => {
  assert.match(workflow("domain-watch.yml"), /^permissions: \{\}\n/m);
  assert.doesNotMatch(workflow("domain-watch.yml"), /: (?:read|write)\b|secrets\./);
});

test("the health watch cannot write to the repository", () => {
  assert.match(workflow("healthz-watch.yml"), /^permissions:\n {2}contents: read\n/m);
  assert.doesNotMatch(workflow("healthz-watch.yml"), /: write/);
});

describe("the shape of the census workflow", () => {
  const text = workflow("tier-census.yml");
  const jobs = jobsOf("tier-census.yml");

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

  // The commit the run started from is the one before the new reading.
  test("a pushed reading is proved on the branch that holds it", () => {
    assert.match(jobs.collect, /^ {4}outputs:\n {6}committed: \$\{\{ steps\.commit\.outputs\.committed \}\}\n/m);
    assert.match(jobs.prove, /^ {4}needs: collect\n {4}if: needs\.collect\.outputs\.committed == 'true'\n/m);
    assert.match(jobs.prove, /uses: actions\/checkout@.*\n {8}with:\n {10}ref: \$\{\{ github\.ref_name \}\}\n/);
  });
});
