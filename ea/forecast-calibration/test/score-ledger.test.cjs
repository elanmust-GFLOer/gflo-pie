"use strict";
// The ledger scorer (src/score-ledger.cjs), tested on temporary local repositories.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { scoreLedger, DEFAULT_LEDGER, DEFAULT_POLICY, DEFAULT_CLASSES } = require("../src/score-ledger.cjs");
const v3 = require("../src/scorer-v3.cjs");
const CLASSES = fs.readFileSync(path.join(__dirname, "..", "policy", "reference-classes-v0.1.json"), "utf8");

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
  write(DEFAULT_CLASSES, CLASSES);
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
    counterArguments: ["synthetic"], resolutionRule: { kind: "MECHANICAL", text: "56 passing, 0 failing", check: { type: "MOCHA_SUMMARY", expectedPass: 56, onCrash: "FAIL" } },
    dependencyGroup: "g", forecaster: { type: "ENGINEERING_AGENT", id: "gflo-ea", operator: "github:owner" },
    referenceClass: "first-run/never-executed/regression-suite", ...over,
  };
}
function resolution(head, over = {}) {
  return {
    kind: "resolution", forecastId: head.forecastId, forecastCommitment: v3.commitmentHashV3(head), outcome: "PASS", unresolvedReason: null,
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

test("a run that stops before its summary is a FAIL, and its error becomes knowledge", () => {
  const r = repo();
  try {
    const CRASH = "Compiling 5 files\nError HH600: Compilation failed\n    at compile (hardhat/builtin-tasks.js:1:1)\nEA_RUN_EXIT_CODE=1\n";
    const f = forecast("led-12", 0.3);
    r.merge("forecast", [[at("led-12", "v1.json"), json(f)]], "2027-06-01T10:00:00Z");
    r.merge("resolution", [[at("led-12", "resolution.json"), json(resolution(f, { outcome: "FAIL", evidence: { uri: "synthetic://run/2/tests.log", sha256: sha(CRASH) } }))],
      [at("led-12", `evidence/${sha(CRASH)}.log`), CRASH]], "2027-06-20T00:00:00Z");
    const out = scoreLedger({ repoDir: r.dir });
    assert.equal(out.report.nScored, 1, "the crash counts as FAIL, not as unknowable");
    assert.ok(Math.abs(out.report.brier - 0.09) < 1e-12);
    const d = out.report.digests[0];
    assert.equal(d.category, "CRASH_BEFORE_SUMMARY");
    assert.equal(d.evidence.exitCode, 1);
    assert.equal(d.evidence.firstErrorLine, "Error HH600: Compilation failed");
    assert.equal(d.errorDirection, "TOO_HIGH");
    assert.deepEqual(out.report.knowledgeDebt, ["led-12"], "a resolved forecast without a lesson is listed");
  } finally {
    r.cleanup();
  }
});

test("a merged lesson must match the facts, and it clears the knowledge debt", () => {
  const FAIL_LOG = "  55 passing (3s)\n  1 failing\n\n  1) BridgeWorker\n       reports results with the lease token:\n     AssertionError: expected 409 to equal 200\n";
  const setup = () => {
    const r = repo();
    const f = forecast("led-13", 0.7);
    r.merge("forecast", [[at("led-13", "v1.json"), json(f)]], "2027-06-01T10:00:00Z");
    r.merge("resolution", [[at("led-13", "resolution.json"), json(resolution(f, { outcome: "FAIL", evidence: { uri: "synthetic://run/3/tests.log", sha256: sha(FAIL_LOG) } }))],
      [at("led-13", `evidence/${sha(FAIL_LOG)}.log`), FAIL_LOG]], "2027-06-20T00:00:00Z");
    const facts = scoreLedger({ repoDir: r.dir }).report.digests[0];
    const lesson = (over = {}) => ({
      kind: "lesson", forecastId: "led-13", version: 1, supersedes: null,
      resolutionCommitment: facts.resolutionCommitment, digestCommitment: facts.digestCommitment,
      findings: [{ kind: "DEFECT", text: "The worker sends the lease token in the wrong header; the mock API answers 409.", evidence: null }],
      proposals: [{ kind: "TEST_GAP", text: "Add a unit test for the lease-token header before the next run." }],
      author: { type: "ENGINEERING_AGENT", id: "gflo-ea", operator: "github:owner" }, ...over,
    });
    return { r, facts, lesson };
  };
  {
    const { r, facts, lesson } = setup();
    try {
      assert.equal(facts.category, "DEFECT_SIGNAL");
      assert.deepEqual(facts.evidence.failingCases, [{ title: "BridgeWorker › reports results with the lease token", firstErrorLine: "AssertionError: expected 409 to equal 200" }]);
      r.merge("lesson", [[at("led-13", "lesson-v1.json"), json(lesson())]], "2027-06-21T00:00:00Z");
      const out = scoreLedger({ repoDir: r.dir });
      assert.deepEqual(out.report.knowledgeDebt, []);
      assert.deepEqual(out.report.lessons, [{ forecastId: "led-13", versions: 1, category: "DEFECT_SIGNAL", findings: ["DEFECT"], proposals: 1 }]);
      assert.deepEqual(out.report.proposals.map((p) => p.kind), ["TEST_GAP"]);
      assert.equal(out.report.referenceClasses.find((c) => c.referenceClass === "first-run/never-executed/regression-suite").nLessons, 1);
      r.git(["checkout", "-q", "-b", "remove"], "2027-06-23T00:00:00Z");
      fs.rmSync(path.join(r.dir, at("led-13", "lesson-v1.json")));
      r.git(["add", "-A"], "2027-06-23T00:00:00Z");
      r.git(["commit", "-q", "-m", "remove lesson"], "2027-06-23T00:00:00Z");
      r.git(["checkout", "-q", "main"], "2027-06-23T00:00:00Z");
      r.git(["merge", "-q", "--no-ff", "-m", "merge remove", "remove"], "2027-06-23T00:00:00Z");
      assert.throws(() => scoreLedger({ repoDir: r.dir }), (e) => e.code === "LEDGER_TAMPERED", "a lesson cannot be deleted either");
    } finally {
      r.cleanup();
    }
  }
  {
    const { r, lesson } = setup();
    try {
      r.merge("lesson", [[at("led-13", "lesson-v1.json"), json(lesson({ digestCommitment: "0x" + "a".repeat(64) }))]], "2027-06-21T00:00:00Z");
      assert.throws(() => scoreLedger({ repoDir: r.dir }), (e) => e.code === "LESSON_INCONSISTENT", "a lesson cannot claim other facts");
    } finally {
      r.cleanup();
    }
  }
  {
    const { r, lesson } = setup();
    try {
      r.direct([[at("led-13", "lesson-v1.json"), json(lesson())]], "2027-06-21T00:00:00Z");
      const out = scoreLedger({ repoDir: r.dir });
      assert.deepEqual(out.issues.map((i) => i.code), ["LESSON_NOT_MERGED"]);
      assert.deepEqual(out.report.knowledgeDebt, ["led-13"], "an unapproved lesson does not count");
    } finally {
      r.cleanup();
    }
  }
});

test("a lesson added before its resolution stops the scoring", () => {
  const r = repo();
  try {
    const LOG2 = "  56 passing (3s)\n";
    const f = forecast("led-14", 0.6);
    const res = resolution(f, { evidence: { uri: "synthetic://run/4/tests.log", sha256: sha(LOG2) } });
    r.merge("forecast", [[at("led-14", "v1.json"), json(f)]], "2027-06-01T10:00:00Z");
    r.merge("early-lesson", [[at("led-14", "lesson-v1.json"), json({
      kind: "lesson", forecastId: "led-14", version: 1, supersedes: null,
      resolutionCommitment: v3.commitmentHashV3(res), digestCommitment: "0x" + "b".repeat(64),
      findings: [{ kind: "ASSUMPTION_HELD", text: "Written before the outcome.", evidence: null }], proposals: [],
      author: { type: "ENGINEERING_AGENT", id: "gflo-ea", operator: "github:owner" },
    })]], "2027-06-10T00:00:00Z");
    r.merge("resolution", [[at("led-14", "resolution.json"), json(res)], [at("led-14", `evidence/${sha(LOG2)}.log`), LOG2]], "2027-06-20T00:00:00Z");
    assert.throws(() => scoreLedger({ repoDir: r.dir }), (e) => e.code === "LESSON_BEFORE_RESOLUTION");
  } finally {
    r.cleanup();
  }
});

test("an UNRESOLVED outcome keeps its reason as knowledge", () => {
  const r = repo();
  try {
    const f = forecast("led-15", 0.4);
    r.merge("forecast", [[at("led-15", "v1.json"), json(f)]], "2027-06-01T10:00:00Z");
    r.merge("resolution", [[at("led-15", "resolution.json"), json(resolution(f, { outcome: "UNRESOLVED", unresolvedReason: "RUNNER_NOT_QUALIFIED" }))]], "2027-06-20T00:00:00Z");
    const out = scoreLedger({ repoDir: r.dir });
    assert.equal(out.report.nUnresolved, 1);
    assert.equal(out.report.digests[0].category, "RUN_NOT_POSSIBLE");
    assert.equal(out.report.digests[0].unresolvedReason, "RUNNER_NOT_QUALIFIED");
    assert.equal(out.report.digests[0].evidence, null, "no log was pinned in the ledger");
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

// EA-FL-001-D: policy v0.2. Only witnesses merged after main's protected base are VERIFIED.
const v2 = require("../src/scorer-v2.cjs");
const policyV2 = (base, since) => ({
  policy: "ea-forecast-policy/v0.2", mainProtectedSince: since, protectedBaseCommit: base,
  evidence: "docs/evidence/synthetic/README.md", note: "synthetic test policy v0.2",
});
const gradeOf = (out, id) => out.report.forecasts.find((f) => f.forecastId === id).witnessGrade;

test("policy v0.2: a witness merged after the protected base is VERIFIED, one before it is not", () => {
  const r = repo();
  try {
    const before = forecast("prot-1", 0.8);
    const after = forecast("prot-2", 0.7);
    r.merge("forecast-before", [[at("prot-1", "v1.json"), json(before)]], "2027-05-02T00:00:00Z");
    const base = r.git(["rev-parse", "HEAD"]).trim();
    r.merge("forecast-after", [[at("prot-2", "v1.json"), json(after)]], "2027-05-04T00:00:00Z");
    r.merge("policy", [[DEFAULT_POLICY, JSON.stringify(policyV2(base, "2027-05-03T00:00:00Z"))]], "2027-05-05T00:00:00Z");
    r.merge("resolutions", [
      [at("prot-1", "resolution.json"), json(resolution(before))], [at("prot-1", `evidence/${sha(LOG)}.log`), LOG],
      [at("prot-2", "resolution.json"), json(resolution(after))], [at("prot-2", `evidence/${sha(LOG)}.log`), LOG],
    ], "2027-06-20T00:00:00Z");
    const out = scoreLedger({ repoDir: r.dir });
    assert.deepEqual(out.issues, []);
    assert.deepEqual(out.policy, { policy: "ea-forecast-policy/v0.2", mainProtectedSince: "2027-05-03T00:00:00Z", protectedBaseCommit: base, witnessesAfterBase: 1 });
    assert.equal(gradeOf(out, "prot-1"), "REPORTED_ONLY", "merged before the protection");
    assert.equal(gradeOf(out, "prot-2"), "VERIFIED", "merged after the protected base");
    assert.equal(out.report.witnessGrade, "REPORTED_ONLY", "the headline is VERIFIED only when every scored witness is");
    // The scorer itself reads no git: without the caller's set, nothing is VERIFIED under v0.2.
    const input = { forecasts: [before, after], witnesses: out.witnesses, resolutions: [resolution(before), resolution(after)], lessons: [] };
    const bare = v3.scoreV3(input, { evidence: { [sha(LOG)]: LOG }, policy: policyV2(base, "2027-05-03T00:00:00Z") });
    assert.ok(bare.forecasts.every((f) => f.witnessGrade === "REPORTED_ONLY"));
  } finally {
    r.cleanup();
  }
});

test("policy v0.2: a merge after the base but dated before the protection stays REPORTED_ONLY", () => {
  const r = repo();
  try {
    r.merge("start", [[`${DEFAULT_LEDGER}/notes.md`, "start\n"]], "2027-05-01T00:00:00Z");
    const base = r.git(["rev-parse", "HEAD"]).trim();
    const f = forecast("prot-3", 0.8);
    r.merge("forecast", [[at("prot-3", "v1.json"), json(f)]], "2027-05-02T12:00:00Z");
    r.merge("policy", [[DEFAULT_POLICY, JSON.stringify(policyV2(base, "2027-05-03T00:00:00Z"))]], "2027-05-05T00:00:00Z");
    r.merge("resolution", [[at("prot-3", "resolution.json"), json(resolution(f))], [at("prot-3", `evidence/${sha(LOG)}.log`), LOG]], "2027-06-20T00:00:00Z");
    const out = scoreLedger({ repoDir: r.dir });
    assert.equal(out.policy.witnessesAfterBase, 1);
    assert.equal(gradeOf(out, "prot-3"), "REPORTED_ONLY");
  } finally {
    r.cleanup();
  }
});

test("policy v0.2: a base that is not on main's first-parent line stops the scoring", () => {
  const r = repo();
  try {
    r.merge("side", [[`${DEFAULT_LEDGER}/notes.md`, "side\n"]], "2027-05-01T00:00:00Z");
    const sideTip = r.git(["rev-parse", "side"]).trim();
    r.merge("policy", [[DEFAULT_POLICY, JSON.stringify(policyV2(sideTip, "2027-05-03T00:00:00Z"))]], "2027-05-05T00:00:00Z");
    assert.throws(() => scoreLedger({ repoDir: r.dir }), (e) => e.code === "BASE_NOT_ON_MAIN");
  } finally {
    r.cleanup();
  }
});

test("policy v0.2: the pinned file is valid, v0.1 stays valid, and malformed policies are refused", () => {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "policy", f), "utf8"));
  const pinned = v2.validatePolicy(read("forecast-policy-v0.2.json"));
  assert.equal(pinned.mainProtectedSince, "2026-12-01T11:50:13Z");
  assert.equal(pinned.protectedBaseCommit, "eabb01c1c852c81a2556eb80c0fcf33a63ac127e");
  assert.equal(pinned.evidence, "docs/evidence/gflo-pie-ruleset/2026-12-01/README.md");
  assert.equal(v2.validatePolicy(read("forecast-policy-v0.1.json")).mainProtected, false, "v0.1 is unchanged");
  assert.equal(DEFAULT_POLICY, "ea/forecast-calibration/policy/forecast-policy-v0.2.json");
  const good = policyV2("a".repeat(40), "2026-12-01T11:50:13Z");
  const bad = {
    "missing evidence": (({ evidence, ...rest }) => rest)(good),
    "extra key": { ...good, mainProtected: true },
    "hour 24": { ...good, mainProtectedSince: "2026-12-01T24:00:00Z" },
    "30 February": { ...good, mainProtectedSince: "2026-02-30T00:00:00Z" },
    "no Z": { ...good, mainProtectedSince: "2026-12-01T11:50:13" },
    "short base": { ...good, protectedBaseCommit: "eabb01c" },
    "upper-case base": { ...good, protectedBaseCommit: "A".repeat(40) },
    "empty note": { ...good, note: "" },
    "v0.1 with a v0.2 field": { policy: "ea-forecast-policy/v0.1", mainProtected: true, note: "x", protectedBaseCommit: "a".repeat(40) },
  };
  for (const [name, p] of Object.entries(bad)) assert.throws(() => v2.validatePolicy(p), (e) => e.code === "INVALID_POLICY", name);
});
