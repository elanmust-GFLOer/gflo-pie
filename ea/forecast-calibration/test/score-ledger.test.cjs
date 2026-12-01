"use strict";
// The ledger scorer (src/score-ledger.cjs), tested on temporary local repositories.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { scoreLedger, DEFAULT_LEDGER, DEFAULT_POLICY } = require("../src/score-ledger.cjs");
const v2 = require("../src/scorer-v2.cjs");

const IDENTITY = ["-c", "user.name=synthetic", "-c", "user.email=synthetic@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"];
const POLICY = { policy: "ea-forecast-policy/v0.1", mainProtected: false, note: "synthetic test policy" };
const LOG = "  56 passing (3s)\n";
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ea-ledger-"));
  const git = (args, date = "2027-05-01T00:00:00Z") =>
    execFileSync("git", [...IDENTITY, ...args], { cwd: dir, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  };
  git(["init", "-q"]);
  write(DEFAULT_POLICY, JSON.stringify(POLICY));
  write(`${DEFAULT_LEDGER}/README.md`, "synthetic ledger\n");
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "init"]);
  // Merges files into main through a branch, as a pull request would.
  const merge = (branch, entries, date) => {
    git(["checkout", "-q", "-b", branch], date);
    for (const [rel, content] of entries) write(rel, content);
    git(["add", "-A"], date);
    git(["commit", "-q", "-m", branch], date);
    git(["checkout", "-q", "main"], date);
    git(["merge", "-q", "--no-ff", "-m", `merge ${branch}`, branch], date);
  };
  const direct = (entries, date) => {
    for (const [rel, content] of entries) write(rel, content);
    git(["add", "-A"], date);
    git(["commit", "-q", "-m", "direct"], date);
  };
  return { dir, git, write, merge, direct, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function forecast(id, p, over = {}) {
  return {
    kind: "forecast", forecastId: id, version: 1, supersedes: null,
    event: "all 56 synthetic cases pass", scope: { repository: "elanmust-GFLOer/gflo-pie", commit: "8d2a9cb68789ecbae2dbed78668d204869ff97e5" },
    deadlineUtc: "2027-06-30T12:00:00Z", p, baselineP: 0.5, sources: ["synthetic"], model: { product: "synthetic", promptVersion: "t" },
    counterArguments: ["synthetic"], resolutionRule: { kind: "MECHANICAL", text: "56 passing, 0 failing", check: { type: "MOCHA_SUMMARY", expectedPass: 56 } },
    dependencyGroup: "g", forecaster: { type: "ENGINEERING_AGENT", id: "gflo-ea", operator: "github:owner" }, ...over,
  };
}
function resolution(head, over = {}) {
  return {
    kind: "resolution", forecastId: head.forecastId, forecastCommitment: v2.commitmentHashV2(head), outcome: "PASS",
    outcomeKnownAt: "2027-06-15T09:00:00Z", evidence: { uri: "synthetic://run/1/tests.log", sha256: sha(LOG) },
    resolver: { type: "CI_SYSTEM", id: "github-actions", operator: null }, resolvedAt: "2027-06-15T10:00:00Z", ...over,
  };
}
const at = (id, file) => `${DEFAULT_LEDGER}/${id}/${file}`;
const json = (x) => JSON.stringify(x, null, 2) + "\n";

test("a merged forecast, resolution and evidence are scored from main", () => {
  const r = repo();
  try {
    const f = forecast("led-1", 0.8);
    r.merge("forecast", [[at("led-1", "v1.json"), json(f)]], "2027-06-01T10:00:00Z");
    r.merge("resolution", [[at("led-1", "resolution.json"), json(resolution(f))], [at("led-1", `evidence/${sha(LOG)}.log`), LOG]], "2027-06-20T00:00:00Z");
    r.write(at("led-2", "v1.json"), json(forecast("led-2", 0.3))); // in the working tree only: not on main, not scored
    const out = scoreLedger({ repoDir: r.dir, ref: "main" });
    assert.equal(out.issues.length, 0);
    assert.equal(out.witnesses.length, 1);
    assert.equal(out.witnesses[0].witnessedAt, "2027-06-01T10:00:00Z");
    assert.equal(out.report.nForecasts, 1, "only what is on main is scored");
    assert.equal(out.report.nScored, 1);
    assert.equal(out.report.forecasts[0].status, "SCORED");
    assert.equal(out.report.witnessGrade, "REPORTED_ONLY", "the pinned policy says main is not protected");
    assert.ok(Math.abs(out.report.brier - 0.04) < 1e-12);
  } finally {
    r.cleanup();
  }
});

test("a forecast changed after it was witnessed stops the scoring", () => {
  const r = repo();
  try {
    const f = forecast("led-3", 0.8);
    r.merge("forecast", [[at("led-3", "v1.json"), json(f)]], "2027-06-01T10:00:00Z");
    r.merge("edit", [[at("led-3", "v1.json"), json({ ...f, p: 0.99 })]], "2027-06-16T00:00:00Z");
    assert.throws(() => scoreLedger({ repoDir: r.dir }), (e) => e.code === "LEDGER_TAMPERED");
  } finally {
    r.cleanup();
  }
});

test("deleting a recorded forecast, resolution or evidence stops the scoring", () => {
  const FAIL_LOG = "  55 passing (3s)\n  1 failing\n";
  for (const [label, remove] of [
    ["the whole forecast folder", (r) => fs.rmSync(path.join(r.dir, DEFAULT_LEDGER, "led-11"), { recursive: true })],
    ["only the resolution", (r) => fs.rmSync(path.join(r.dir, at("led-11", "resolution.json")))],
    ["only the evidence", (r) => fs.rmSync(path.join(r.dir, at("led-11", `evidence/${sha(FAIL_LOG)}.log`)))],
  ]) {
    const r = repo();
    try {
      const f = forecast("led-11", 0.9);
      r.merge("forecast", [[at("led-11", "v1.json"), json(f)]], "2027-06-01T10:00:00Z");
      r.merge("resolution", [[at("led-11", "resolution.json"), json(resolution(f, { outcome: "FAIL", evidence: { uri: "synthetic://run/1/tests.log", sha256: sha(FAIL_LOG) } }))],
        [at("led-11", `evidence/${sha(FAIL_LOG)}.log`), FAIL_LOG]], "2027-06-20T00:00:00Z");
      assert.equal(scoreLedger({ repoDir: r.dir }).report.nScored, 1, "an unfavourable result is scored");
      r.git(["checkout", "-q", "-b", "remove"], "2027-06-21T00:00:00Z");
      remove(r);
      r.git(["add", "-A"], "2027-06-21T00:00:00Z");
      r.git(["commit", "-q", "-m", "remove"], "2027-06-21T00:00:00Z");
      r.git(["checkout", "-q", "main"], "2027-06-21T00:00:00Z");
      r.git(["merge", "-q", "--no-ff", "-m", "merge remove", "remove"], "2027-06-21T00:00:00Z");
      assert.throws(() => scoreLedger({ repoDir: r.dir }), (e) => e.code === "LEDGER_TAMPERED", label);
    } finally {
      r.cleanup();
    }
  }
  const r = repo();
  try {
    r.merge("notes", [[`${DEFAULT_LEDGER}/README.md`, "edited notes\n"]], "2027-06-01T10:00:00Z");
    assert.equal(scoreLedger({ repoDir: r.dir }).issues.length, 0, "top-level notes such as README.md may change");
  } finally {
    r.cleanup();
  }
});

test("a forecast committed straight to main is reported and scored as unwitnessed", () => {
  const r = repo();
  try {
    const f = forecast("led-4", 0.8);
    r.direct([[at("led-4", "v1.json"), json(f)]], "2027-01-01T00:00:00Z");
    r.merge("resolution", [[at("led-4", "resolution.json"), json(resolution(f))], [at("led-4", `evidence/${sha(LOG)}.log`), LOG]], "2027-06-20T00:00:00Z");
    const out = scoreLedger({ repoDir: r.dir });
    assert.deepEqual(out.issues.map((i) => i.code), ["NOT_A_MERGE"]);
    assert.equal(out.report.forecasts[0].status, "UNWITNESSED");
    assert.equal(out.report.nScored, 0);
  } finally {
    r.cleanup();
  }
});

test("evidence is keyed by its bytes, not its name", () => {
  const r = repo();
  try {
    const f = forecast("led-5", 0.8);
    r.merge("forecast", [[at("led-5", "v1.json"), json(f)]], "2027-06-01T10:00:00Z");
    const forged = "  55 passing (3s)\n  1 failing\n";
    r.merge("resolution", [[at("led-5", "resolution.json"), json(resolution(f))], [at("led-5", `evidence/${sha(LOG)}.log`), forged]], "2027-06-20T00:00:00Z");
    const out = scoreLedger({ repoDir: r.dir });
    assert.deepEqual(out.issues.map((i) => i.code), ["EVIDENCE_NAME_MISMATCH"]);
    assert.equal(out.report.forecasts[0].verification, "UNVERIFIABLE", "the pinned log is not in the ledger");
    assert.equal(out.report.nScored, 0);
  } finally {
    r.cleanup();
  }
});

test("the ledger layout is enforced", () => {
  const cases = [
    ["a version file holding another version", at("led-6", "v2.json"), json(forecast("led-6", 0.5))],
    ["a record in another forecast's folder", at("led-7", "v1.json"), json(forecast("led-x", 0.5))],
    ["an unknown file", at("led-8", "notes.md"), "notes\n"],
    ["a file that is not JSON", at("led-9", "v1.json"), "{ not json"],
  ];
  for (const [label, file, content] of cases) {
    const r = repo();
    try {
      r.merge("bad", [[file, content]], "2027-06-01T10:00:00Z");
      assert.throws(() => scoreLedger({ repoDir: r.dir }), (e) => e.code === "LEDGER_LAYOUT", label);
    } finally {
      r.cleanup();
    }
  }
});

test("only main is scored, and the CLI prints the same report", () => {
  const r = repo();
  try {
    const f = forecast("led-10", 0.8);
    r.merge("forecast", [[at("led-10", "v1.json"), json(f)]], "2027-06-01T10:00:00Z");
    assert.throws(() => scoreLedger({ repoDir: r.dir, ref: "forecast" }), (e) => e.code === "INVALID_REF");
    const cli = path.join(__dirname, "..", "src", "score-ledger.cjs");
    const out = JSON.parse(execFileSync(process.execPath, [cli, "--repo", r.dir, "--ref", "main"], { encoding: "utf8" }));
    assert.deepEqual(out, JSON.parse(JSON.stringify(scoreLedger({ repoDir: r.dir, ref: "main" }))));
    assert.equal(out.report.nPending, 1);
    assert.throws(() => execFileSync(process.execPath, [cli, "--repo", r.dir, "--ref", "HEAD"], { stdio: "pipe" }), "a non-main ref exits non-zero");
  } finally {
    r.cleanup();
  }
});
