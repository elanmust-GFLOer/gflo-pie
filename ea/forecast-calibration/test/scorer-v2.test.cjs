"use strict";
// EA-FL-001-B (scorer v0.2) synthetic tests: the version chain (C), witness timing (A) and
// recomputed mechanical outcomes (B). All data is synthetic; there are no real forecasts yet.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const v2 = require("../src/scorer-v2.cjs");

const POLICY = Object.freeze({ policy: "ea-forecast-policy/v0.1", mainProtected: false, note: "test policy" });
const PROTECTED = Object.freeze({ ...POLICY, mainProtected: true });
const EPS = 1e-12;
const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < EPS, `${label}: ${actual} != ${expected}`);
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const hash = (record) => v2.commitmentHashV2(record);

const TAP_PASS = "TAP version 13\n# tests 56\n# pass 56\n# fail 0\n";
const TAP_FAIL = "TAP version 13\n# tests 56\n# pass 55\n# fail 1\n";
const EVIDENCE = Object.freeze({ [sha(TAP_PASS)]: TAP_PASS, [sha(TAP_FAIL)]: TAP_FAIL });
const CI = Object.freeze({ type: "CI_SYSTEM", id: "github-actions", operator: null });
const EA = Object.freeze({ type: "ENGINEERING_AGENT", id: "gflo-ea", operator: "github:owner" });

function forecast(id, p, over = {}) {
  return {
    kind: "forecast",
    forecastId: id,
    version: 1,
    supersedes: null,
    event: `all 56 regression cases pass for ${id}`,
    scope: { repository: "elanmust-GFLOer/gflo-pie", commit: "8d2a9cb68789ecbae2dbed78668d204869ff97e5" },
    deadlineUtc: "2027-06-30T12:00:00Z",
    p,
    baselineP: 0.5,
    sources: ["synthetic"],
    model: { product: "synthetic", promptVersion: "test-v2" },
    counterArguments: ["synthetic counter-argument"],
    resolutionRule: { kind: "MECHANICAL", text: "PASS iff the TAP summary shows 56/56", check: { type: "TAP_SUMMARY", expectedPass: 56 } },
    dependencyGroup: `group-${id}`,
    forecaster: { ...EA },
    ...over,
  };
}
const next = (prev, over = {}) => ({ ...prev, version: prev.version + 1, supersedes: hash(prev), ...over });
const witness = (record, witnessedAt, type = "GIT_MERGE") => ({ kind: "witness", commitment: hash(record), type, ref: "synthetic-ref", witnessedAt });
function resolution(head, outcome, evidenceText = TAP_PASS, over = {}) {
  return {
    kind: "resolution",
    forecastId: head.forecastId,
    forecastCommitment: hash(head),
    outcome,
    outcomeKnownAt: "2027-06-15T09:00:00Z",
    evidence: { uri: "synthetic://ci/run/log", sha256: sha(evidenceText) },
    resolver: { ...CI },
    resolvedAt: "2027-06-15T10:00:00Z",
    ...over,
  };
}
const run = (forecasts, witnesses, resolutions, evidence = EVIDENCE, policy = POLICY) =>
  v2.scoreV2({ forecasts, witnesses, resolutions }, { evidence, policy });
const detail = (r, id) => r.forecasts.find((d) => d.forecastId === id);

test("a verified mechanical forecast, witnessed in time, is scored", () => {
  const f = forecast("aaa-1", 0.8);
  const r = run([f], [witness(f, "2027-06-01T10:00:00Z")], [resolution(f, "PASS")]);
  assert.equal(r.nScored, 1);
  close(r.brier, 0.04, "brier");
  close(r.bss, 0.84, "bss");
  assert.deepEqual(detail(r, "aaa-1"), {
    forecastId: "aaa-1", versions: 1, scoredVersion: 1, timing: "IN_TIME", verification: "VERIFIED",
    independence: "NO_OBVIOUS_CONFLICT", witnessGrade: "REPORTED_ONLY", status: "SCORED",
  });
  assert.equal(r.witnessGrade, "REPORTED_ONLY", "main is not protected, so a git witness is reported only");
});

test("C: all versions are kept; the latest version witnessed in time is scored", () => {
  const f1 = forecast("bbb-1", 0.6);
  const f2 = next(f1, { p: 0.9, sources: ["synthetic", "new evidence"] });
  const r = run([f2, f1], [witness(f1, "2027-06-01T00:00:00Z"), witness(f2, "2027-06-10T00:00:00Z")], [resolution(f2, "PASS")]);
  assert.equal(r.nVersions, 2);
  assert.equal(r.nRevised, 1);
  assert.equal(detail(r, "bbb-1").scoredVersion, 2);
  close(r.brier, 0.01, "brier of the scored version");
  close(r.brierFirstVersion, 0.16, "brier of the first version");
});

test("C: broken chains are rejected", () => {
  const f1 = forecast("ccc-1", 0.6);
  const f2 = next(f1, { p: 0.7 });
  const f3 = next(f2, { p: 0.8 });
  assert.throws(() => run([f1, f2, { ...f2, p: 0.75 }], [], []), (e) => e.code === "VERSION_FORK");
  assert.throws(() => run([f1, f3], [], []), (e) => e.code === "VERSION_GAP");
  assert.throws(() => run([f2], [], []), (e) => e.code === "ORPHAN_VERSION");
  assert.throws(() => run([f1, { ...f2, supersedes: "0x" + "a".repeat(64) }], [], []), (e) => e.code === "BROKEN_CHAIN");
});

test("C: a new version may not change the question, the baseline or the forecaster", () => {
  const f1 = forecast("ddd-1", 0.6);
  for (const [field, value] of [
    ["baselineP", 0.9],
    ["event", "a different event"],
    ["deadlineUtc", "2027-07-31T00:00:00Z"],
    ["scope", { repository: "elanmust-GFLOer/gflo-pie", commit: "0".repeat(40) }],
    ["resolutionRule", { kind: "JUDGMENT", text: "someone decides", check: null }],
    ["dependencyGroup", "another-group"],
    ["forecaster", { type: "HUMAN", id: "github:someone", operator: null }],
  ]) {
    assert.throws(() => run([f1, next(f1, { [field]: value })], [], []), (e) => e.code === "IMMUTABLE_FIELD_CHANGED", field);
  }
  const allowed = next(f1, { p: 0.7, sources: ["more"], model: { product: "other", promptVersion: "v9" }, counterArguments: ["new doubt"] });
  assert.equal(run([f1, allowed], [], []).nVersions, 2);
});

test("C: a resolution names the head it resolved; a later version is rejected", () => {
  const f1 = forecast("eee-1", 0.6);
  const f2 = next(f1, { p: 0.95 });
  assert.throws(() => run([f1, f2], [], [resolution(f1, "PASS")]), (e) => e.code === "VERSION_AFTER_RESOLUTION");
  assert.throws(() => run([f1], [], [resolution(f1, "PASS", TAP_PASS, { forecastCommitment: "0x" + "b".repeat(64) })]), (e) => e.code === "UNKNOWN_COMMITMENT");
  assert.throws(() => run([f1], [{ ...witness(f1, "2027-06-01T00:00:00Z"), commitment: "0x" + "c".repeat(64) }], []), (e) => e.code === "UNKNOWN_COMMITMENT");
});

test("A: a version witnessed when the outcome was already knowable is not scored", () => {
  const f1 = forecast("fff-1", 0.6);
  const f2 = next(f1, { p: 0.99 });
  const late = run([f1, f2], [witness(f1, "2027-06-01T00:00:00Z"), witness(f2, "2027-06-16T00:00:00Z")], [resolution(f2, "PASS")]);
  assert.equal(detail(late, "fff-1").scoredVersion, 1, "the late update does not count");
  close(late.brier, 0.16, "brier of version 1");
  const exact = run([f1, f2], [witness(f1, "2027-06-01T00:00:00Z"), witness(f2, "2027-06-15T09:00:00Z")], [resolution(f2, "PASS")]);
  assert.equal(detail(exact, "fff-1").scoredVersion, 1, "witnessed exactly when the outcome became knowable is too late");
});

test("A: unwitnessed and late forecasts are excluded and counted, never scored", () => {
  const f = forecast("ggg-1", 0.8);
  const none = run([f], [], [resolution(f, "PASS")]);
  assert.equal(detail(none, "ggg-1").status, "UNWITNESSED");
  assert.equal(none.nUnwitnessed, 1);
  assert.equal(none.nScored, 0);
  assert.equal(none.brier, null);
  const afterOutcome = run([f], [witness(f, "2027-06-20T00:00:00Z")], [resolution(f, "PASS")]);
  assert.equal(detail(afterOutcome, "ggg-1").status, "LATE");
  const afterDeadline = run([f], [witness(f, "2027-06-30T12:00:01Z")],
    [resolution(f, "PASS", TAP_PASS, { outcomeKnownAt: "2027-07-01T00:00:00Z", resolvedAt: "2027-07-01T01:00:00Z" })]);
  assert.equal(detail(afterDeadline, "ggg-1").status, "LATE", "a witness after the deadline is late");
  const earliest = run([f], [witness(f, "2027-06-20T00:00:00Z"), witness(f, "2027-06-01T00:00:00Z", "REKOR")], [resolution(f, "PASS")]);
  assert.equal(detail(earliest, "ggg-1").status, "SCORED", "the earliest witness counts");
});

test("A: the witness grade follows the pinned policy", () => {
  const f = forecast("hhh-1", 0.8);
  const res = [resolution(f, "PASS")];
  assert.equal(run([f], [witness(f, "2027-06-01T00:00:00Z")], res).witnessGrade, "REPORTED_ONLY");
  assert.equal(run([f], [witness(f, "2027-06-01T00:00:00Z")], res, EVIDENCE, PROTECTED).witnessGrade, "VERIFIED");
  assert.equal(run([f], [witness(f, "2027-06-01T00:00:00Z", "REKOR")], res, EVIDENCE, PROTECTED).witnessGrade, "REPORTED_ONLY",
    "v0.2 does not verify transparency-log or timestamp-authority signatures");
  assert.throws(() => run([f], [], [], EVIDENCE, { ...POLICY, mainProtected: "yes" }), (e) => e.code === "INVALID_POLICY");
  // Witnesses at the same instant: the stronger grade wins whatever the input order.
  const git = witness(f, "2027-06-01T00:00:00Z");
  const rekor = witness(f, "2027-06-01T00:00:00.000Z", "REKOR");
  for (const ws of [[git, rekor], [rekor, git]]) {
    const r = run([f], ws, res, EVIDENCE, PROTECTED);
    assert.equal(r.witnessGrade, "VERIFIED", ws.map((w) => w.type).join(" then "));
    assert.equal(detail(r, "hhh-1").witnessGrade, "VERIFIED");
  }
  const a = { ...rekor, ref: "a" };
  const b = { ...witness(f, "2027-06-01T00:00:00Z", "RFC3161"), ref: "b" };
  assert.deepEqual(run([f], [a, b], res, EVIDENCE, PROTECTED), run([f], [b, a], res, EVIDENCE, PROTECTED), "equal grades: type and ref decide");
  const pinned = v2.loadPolicy();
  assert.equal(pinned.mainProtected, false, "the pinned policy says main can still be rewritten (DESIGN-006 K14)");
});

test("B: a mechanical outcome is recomputed from the evidence, not trusted", () => {
  const f = forecast("iii-1", 0.8);
  const w = [witness(f, "2027-06-01T00:00:00Z")];
  const missing = run([f], w, [resolution(f, "PASS")], {});
  assert.equal(detail(missing, "iii-1").status, "UNVERIFIABLE");
  assert.equal(missing.nScored, 0);
  const swapped = run([f], w, [resolution(f, "PASS")], { [sha(TAP_PASS)]: TAP_FAIL });
  assert.equal(detail(swapped, "iii-1").verification, "MISMATCH", "content that does not match its sha256");
  const wrongClaim = run([f], w, [resolution(f, "PASS", TAP_FAIL)]);
  assert.equal(detail(wrongClaim, "iii-1").verification, "MISMATCH", "the resolver says PASS, the log says 55/56");
  assert.equal(wrongClaim.nMismatch, 1);
  const fail = run([f], w, [resolution(f, "FAIL", TAP_FAIL)]);
  assert.equal(detail(fail, "iii-1").status, "SCORED");
  close(fail.brier, 0.64, "p = 0.8, y = 0");
  const twoRuns = TAP_PASS + TAP_PASS;
  const ambiguous = run([f], w, [resolution(f, "PASS", twoRuns)], { [sha(twoRuns)]: twoRuns });
  assert.equal(detail(ambiguous, "iii-1").verification, "UNVERIFIABLE", "a log with two summaries proves nothing");
  const asMap = run([f], w, [resolution(f, "PASS")], new Map([[sha(TAP_PASS), Buffer.from(TAP_PASS)]]));
  assert.equal(detail(asMap, "iii-1").status, "SCORED", "evidence may be a Map of Buffers");
});

test("B: test summaries are read strictly", () => {
  const tap = { type: "TAP_SUMMARY", expectedPass: 27 };
  assert.equal(v2.deriveOutcome(tap, "# tests 27\n# pass 27\n# fail 0"), "PASS");
  assert.equal(v2.deriveOutcome(tap, "2026-11-30T21:54:10.5461473Z ℹ tests 27\n2026-11-30T21:54:10.5Z ℹ pass 27\n2026-11-30T21:54:10.6Z ℹ fail 0"), "PASS", "spec reporter with CI timestamps");
  assert.equal(v2.deriveOutcome(tap, "# tests 28\n# pass 28\n# fail 0"), "FAIL", "a different number of tests");
  assert.equal(v2.deriveOutcome(tap, "# tests 27\n# pass 26\n# fail 1"), "FAIL");
  assert.equal(v2.deriveOutcome(tap, "# tests 27\n# pass 27"), null, "a missing counter");
  assert.equal(v2.deriveOutcome(tap, "the log says # pass 27 somewhere\n# tests 27\n# fail 0"), null, "only whole summary lines count");
  const mocha = { type: "MOCHA_SUMMARY", expectedPass: 56 };
  assert.equal(v2.deriveOutcome(mocha, "  56 passing (3s)\n  2 pending\n"), "PASS");
  assert.equal(v2.deriveOutcome(mocha, "  55 passing (3s)\n  1 failing\n"), "FAIL");
  assert.equal(v2.deriveOutcome(mocha, "  56 passing (3s)\n  1 failing\n"), "FAIL");
  assert.equal(v2.deriveOutcome(mocha, "  56 passing\n  56 passing\n"), null);
  assert.equal(v2.deriveOutcome(mocha, "no summary"), null);
});

test("B: judgment outcomes are reported apart, with obvious conflicts flagged", () => {
  const judged = (id, resolver) => {
    const f = forecast(id, 0.7, { resolutionRule: { kind: "JUDGMENT", text: "the design is adopted", check: null } });
    return run([f], [witness(f, "2027-06-01T00:00:00Z")], [resolution(f, "PASS", TAP_PASS, { resolver })]);
  };
  const r = judged("jjj-1", { type: "HUMAN", id: "github:reviewer", operator: null });
  assert.equal(detail(r, "jjj-1").status, "JUDGMENT_UNVERIFIED");
  assert.equal(r.nJudgment, 1);
  assert.equal(r.nScored, 0, "the headline score is mechanical only");
  assert.equal(detail(r, "jjj-1").independence, "NO_OBVIOUS_CONFLICT");
  for (const [label, resolver] of [
    ["the forecaster itself (same id, operator not stated)", { type: "ENGINEERING_AGENT", id: "gflo-ea", operator: null }],
    ["the forecaster's operator", { type: "HUMAN", id: "github:owner", operator: null }],
    ["a sibling agent of the same operator", { type: "CODING_AGENT", id: "other-agent", operator: "github:owner" }],
    ["an agent the forecaster operates", { type: "CODING_AGENT", id: "sub-agent", operator: "gflo-ea" }],
  ]) {
    const c = judged("jjj-2", resolver);
    assert.equal(detail(c, "jjj-2").independence, "CONFLICT", label);
    assert.equal(c.nConflicts, 1, label);
  }
});

test("pending, UNRESOLVED and abstention are counted, never scored as 0", () => {
  const a = forecast("kkk-1", 0.8);
  const b = forecast("kkk-2", 0.8);
  const c = forecast("kkk-3", null);
  const w = [witness(a, "2027-06-01T00:00:00Z"), witness(b, "2027-06-01T00:00:00Z"), witness(c, "2027-06-01T00:00:00Z")];
  const r = run([a, b, c], w, [resolution(b, "UNRESOLVED"), resolution(c, "PASS")]);
  assert.equal(r.nPending, 1);
  assert.equal(r.nUnresolved, 1);
  assert.equal(r.nAbstained, 1);
  assert.equal(r.nScored, 0);
  assert.equal(r.brier, null);
  assert.equal(r.scoredCoverage, 0);
});

test("resolutions are checked against each other and against time", () => {
  const f = forecast("lll-1", 0.8);
  assert.throws(() => run([f], [], [resolution(f, "PASS", TAP_PASS, { resolvedAt: "2027-06-15T08:59:59Z" })]), (e) => e.code === "INVALID_TIME_ORDER");
  assert.throws(() => run([f], [], [resolution(f, "PASS"), resolution(f, "FAIL")]), (e) => e.code === "DUPLICATE_RESOLUTION");
  assert.throws(() => run([f], [], [{ ...resolution(f, "PASS"), forecastId: "lll-9" }]), (e) => e.code === "UNKNOWN_FORECAST_ID");
  assert.throws(() => v2.scoreV2({ forecasts: [] }, { policy: POLICY }), (e) => e.code === "INVALID_INPUT");
});

test("output is deterministic and independent of input order", () => {
  const fs1 = ["mmm-1", "mmm-2", "mmm-3"].map((id, i) => forecast(id, [0.2, 0.55, 0.9][i]));
  const ws = fs1.map((f) => witness(f, "2027-06-01T00:00:00Z"));
  const rs = [resolution(fs1[0], "FAIL", TAP_FAIL), resolution(fs1[1], "PASS"), resolution(fs1[2], "PASS")];
  const a = run(fs1, ws, rs);
  const b = run([...fs1].reverse(), [...ws].reverse(), [...rs].reverse());
  assert.deepEqual(a, b);
  assert.equal(a.nScored, 3);
});

test("timeKey orders fractional seconds by time, not by text", () => {
  assert.ok(v2.timeKey("2027-01-01T00:00:00Z") < v2.timeKey("2027-01-01T00:00:00.5Z"));
  assert.ok(v2.timeKey("2027-01-01T00:00:00.123456789Z") < v2.timeKey("2027-01-01T00:00:00.2Z"));
  assert.equal(v2.timeKey("2027-01-01T00:00:00.5Z"), v2.timeKey("2027-01-01T00:00:00.500Z"));
});
