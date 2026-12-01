"use strict";
// EA-FL-001-C (scorer v0.3) synthetic tests: reference classes, the crash rule, reasons for
// UNRESOLVED, lessons and the knowledge outputs. All data is synthetic (n = 0 real forecasts).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const v3 = require("../src/scorer-v3.cjs");

const POLICY = Object.freeze({ policy: "ea-forecast-policy/v0.1", mainProtected: false, note: "test policy" });
const CLASSES = v3.loadClasses();
const FIRST_RUN = "first-run/never-executed/regression-suite";
const RERUN = "rerun/previously-passing/regression-suite";
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const hash = (r) => v3.commitmentHashV3(r);
const PASS_LOG = "  56 passing (3s)\n";
const FAIL_LOG = "  55 passing (3s)\n  1 failing\n\n  1) Suite\n       case:\n     AssertionError: boom\n";
const CRASH_LOG = "Error HH600: Compilation failed\nEA_RUN_EXIT_CODE=1\n";
const EVIDENCE = Object.fromEntries([PASS_LOG, FAIL_LOG, CRASH_LOG].map((t) => [sha(t), t]));

function forecast(id, p, over = {}, check = {}) {
  return {
    kind: "forecast", forecastId: id, version: 1, supersedes: null, event: `56/56 for ${id}`,
    scope: { repository: "elanmust-GFLOer/gflo-pie", commit: "8d2a9cb68789ecbae2dbed78668d204869ff97e5" },
    deadlineUtc: "2027-06-30T12:00:00Z", p, baselineP: 0.5, sources: [], model: { product: "synthetic", promptVersion: "t" },
    counterArguments: [], resolutionRule: { kind: "MECHANICAL", text: "56/56", check: { type: "MOCHA_SUMMARY", expectedPass: 56, onCrash: "FAIL", ...check } },
    dependencyGroup: `g-${id}`, forecaster: { type: "ENGINEERING_AGENT", id: "gflo-ea", operator: "github:owner" },
    referenceClass: FIRST_RUN, ...over,
  };
}
const witness = (f) => ({ kind: "witness", commitment: hash(f), type: "GIT_MERGE", ref: "r", witnessedAt: "2027-06-01T00:00:00Z" });
function resolution(f, outcome, log, over = {}) {
  return {
    kind: "resolution", forecastId: f.forecastId, forecastCommitment: hash(f), outcome, unresolvedReason: null,
    outcomeKnownAt: "2027-06-15T09:00:00Z", evidence: { uri: "synthetic://log", sha256: sha(log) },
    resolver: { type: "CI_SYSTEM", id: "github-actions", operator: null }, resolvedAt: "2027-06-15T10:00:00Z", ...over,
  };
}
const run = (forecasts, resolutions, lessons = [], evidence = EVIDENCE) =>
  v3.scoreV3({ forecasts, witnesses: forecasts.map(witness), resolutions, lessons }, { evidence, policy: POLICY, classes: CLASSES });
function lesson(out, id, over = {}) {
  const d = out.digests.find((x) => x.forecastId === id);
  return {
    kind: "lesson", forecastId: id, version: 1, supersedes: null, resolutionCommitment: d.resolutionCommitment, digestCommitment: d.digestCommitment,
    findings: [{ kind: "ASSUMPTION_HELD", text: "Static checks predicted the run.", evidence: null }],
    proposals: [{ kind: "BASELINE", text: "Track this class until n >= 5." }],
    author: { type: "ENGINEERING_AGENT", id: "gflo-ea", operator: "github:owner" }, ...over,
  };
}

test("the crash rule: no summary and a non-zero exit code is FAIL only when onCrash says so", () => {
  const check = (onCrash) => ({ type: "MOCHA_SUMMARY", expectedPass: 56, onCrash });
  assert.equal(v3.deriveOutcomeV3(check("FAIL"), CRASH_LOG), "FAIL");
  assert.equal(v3.deriveOutcomeV3(check("UNVERIFIABLE"), CRASH_LOG), null);
  assert.equal(v3.deriveOutcomeV3(check("FAIL"), "Error\nEA_RUN_EXIT_CODE=0\n"), null, "exit 0 without a summary proves nothing");
  assert.equal(v3.deriveOutcomeV3(check("FAIL"), "Error\n"), null, "no exit-code line, no verdict");
  assert.equal(v3.deriveOutcomeV3(check("FAIL"), "EA_RUN_EXIT_CODE=1\nEA_RUN_EXIT_CODE=1\n"), null, "two exit-code lines are ambiguous");
  assert.equal(v3.deriveOutcomeV3(check("FAIL"), PASS_LOG + "EA_RUN_EXIT_CODE=1\n"), "PASS", "a summary decides even with a non-zero exit code");
  const f = forecast("v3-a", 0.3);
  const out = run([f], [resolution(f, "FAIL", CRASH_LOG)]);
  assert.equal(out.nScored, 1);
  assert.equal(out.digests[0].category, "CRASH_BEFORE_SUMMARY");
  const g = forecast("v3-b", 0.3, {}, { onCrash: "UNVERIFIABLE" });
  const kept = run([g], [resolution(g, "FAIL", CRASH_LOG)]);
  assert.equal(kept.digests[0].category, "EVIDENCE_GAP", "the facts are still kept as knowledge");
  assert.equal(kept.digests[0].evidence.firstErrorLine, "Error HH600: Compilation failed");
});

test("every outcome gets a category and its facts", () => {
  const ids = ["c-pass", "c-fail", "c-crash", "c-unres", "c-mismatch", "c-missing"];
  const fs = ids.map((id) => forecast(id, 0.6));
  const rs = [
    resolution(fs[0], "PASS", PASS_LOG),
    resolution(fs[1], "FAIL", FAIL_LOG),
    resolution(fs[2], "FAIL", CRASH_LOG),
    resolution(fs[3], "UNRESOLVED", PASS_LOG, { unresolvedReason: "RUN_NOT_STARTED" }),
    resolution(fs[4], "PASS", FAIL_LOG),
    resolution(fs[5], "PASS", "not in the evidence map"),
  ];
  const out = run(fs, rs);
  const byId = Object.fromEntries(out.digests.map((d) => [d.forecastId, d]));
  assert.equal(byId["c-pass"].category, "CONFIRMED");
  assert.equal(byId["c-pass"].errorDirection, "TOO_LOW");
  assert.equal(byId["c-fail"].category, "DEFECT_SIGNAL");
  assert.deepEqual(byId["c-fail"].evidence.failingCases, [{ title: "Suite › case", firstErrorLine: "AssertionError: boom" }]);
  assert.equal(byId["c-fail"].errorDirection, "TOO_HIGH");
  assert.equal(byId["c-crash"].category, "CRASH_BEFORE_SUMMARY");
  assert.equal(byId["c-unres"].category, "RUN_NOT_POSSIBLE");
  assert.equal(byId["c-unres"].unresolvedReason, "RUN_NOT_STARTED");
  assert.equal(byId["c-mismatch"].category, "RESOLVER_MISMATCH", "the resolver said PASS, the log says 55/56");
  assert.equal(byId["c-missing"].category, "EVIDENCE_GAP");
  assert.equal(byId["c-missing"].evidence, null);
  assert.deepEqual(out.knowledgeDebt, [...ids].sort());
});

test("reference classes are pinned, fixed before the outcome and counted", () => {
  const f = forecast("rc-1", 0.8);
  assert.throws(() => run([forecast("rc-x", 0.5, { referenceClass: "made/up/class" })], []), (e) => e.code === "UNKNOWN_REFERENCE_CLASS");
  const v2f = { ...f, version: 2, supersedes: hash(f), referenceClass: RERUN };
  assert.throws(() => v3.scoreV3({ forecasts: [f, v2f], witnesses: [], resolutions: [], lessons: [] }, { policy: POLICY, classes: CLASSES }),
    (e) => e.code === "IMMUTABLE_FIELD_CHANGED", "a class cannot be changed after the forecast");
  const a = forecast("rc-a", 0.8);
  const b = forecast("rc-b", 0.4);
  const c = forecast("rc-c", 0.9, { referenceClass: RERUN });
  const out = run([a, b, c], [resolution(a, "PASS", PASS_LOG), resolution(b, "FAIL", FAIL_LOG), resolution(c, "PASS", PASS_LOG)]);
  const first = out.referenceClasses.find((x) => x.referenceClass === FIRST_RUN);
  assert.deepEqual(first, { referenceClass: FIRST_RUN, nForecasts: 2, nVerifiedOutcomes: 2, nPass: 1, passRate: 0.5, nScored: 2, brier: (0.04 + 0.16) / 2, nLessons: 0 });
  assert.equal(out.referenceClasses.find((x) => x.referenceClass === RERUN).passRate, 1);
  assert.equal(out.referenceClasses.find((x) => x.referenceClass === "static/hash-or-tree-match").nForecasts, 0);
});

test("lessons must name the real facts, form a chain, and their proposals are listed, not applied", () => {
  const f = forecast("ls-1", 0.7);
  const res = resolution(f, "FAIL", FAIL_LOG);
  const base = run([f], [res]);
  const l1 = lesson(base, "ls-1");
  const out = run([f], [res], [l1]);
  assert.deepEqual(out.knowledgeDebt, []);
  assert.deepEqual(out.lessons, [{ forecastId: "ls-1", versions: 1, category: "DEFECT_SIGNAL", findings: ["ASSUMPTION_HELD"], proposals: 1 }]);
  assert.deepEqual(out.proposals, [{ forecastId: "ls-1", lessonVersion: 1, kind: "BASELINE", text: "Track this class until n >= 5." }]);
  const l2 = { ...l1, version: 2, supersedes: hash(l1), findings: [{ kind: "DEFECT", text: "Corrected: a defect, not a held assumption.", evidence: null }], proposals: [] };
  const corrected = run([f], [res], [l2, l1]);
  assert.equal(corrected.lessons[0].versions, 2);
  assert.deepEqual(corrected.lessons[0].findings, ["DEFECT"], "the latest version is current; the first is kept");
  assert.deepEqual(corrected.proposals, []);
  assert.throws(() => run([f], [res], [{ ...l1, digestCommitment: "0x" + "0".repeat(64) }]), (e) => e.code === "LESSON_INCONSISTENT");
  assert.throws(() => run([f], [res], [{ ...l1, resolutionCommitment: "0x" + "1".repeat(64) }]), (e) => e.code === "LESSON_INCONSISTENT");
  assert.throws(() => run([f], [res], [l1, { ...l2, supersedes: "0x" + "2".repeat(64) }]), (e) => e.code === "LESSON_INCONSISTENT");
  assert.throws(() => run([f], [res], [l2]), (e) => e.code === "LESSON_INCONSISTENT", "version 2 without version 1");
  assert.throws(() => run([f], [], [l1]), (e) => e.code === "LESSON_INCONSISTENT", "a lesson needs a resolution");
});

test("the v0.2 rules still hold under v0.3", () => {
  const f = forecast("old-1", 0.8);
  const late = v3.scoreV3({ forecasts: [f], witnesses: [{ ...witness(f), witnessedAt: "2027-06-20T00:00:00Z" }], resolutions: [resolution(f, "PASS", PASS_LOG)], lessons: [] },
    { evidence: EVIDENCE, policy: POLICY, classes: CLASSES });
  assert.equal(late.forecasts[0].status, "LATE");
  assert.equal(late.digests[0].category, "CONFIRMED", "a late forecast is not scored, but its outcome is still knowledge");
  assert.equal(late.digests[0].squaredError, null);
  assert.throws(() => run([f], [resolution(f, "UNRESOLVED", PASS_LOG)]), (e) => e.code === "INVALID_UNRESOLVED_REASON");
  assert.throws(() => v3.validateClasses({ policy: "ea-reference-classes/v0.1", note: "n", classes: [{ id: "a/b/c", description: "x" }, { id: "a/b/c", description: "y" }] }),
    (e) => e.code === "INVALID_POLICY", "class ids are unique");
});
