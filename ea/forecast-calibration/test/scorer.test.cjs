"use strict";
// EA-FL-001-A synthetic tests. All data is synthetic; there are no real forecasts yet (n = 0).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  FORECAST_FIELDS, RESOLUTION_FIELDS, UTC_PATTERN, validateForecast, validateResolution,
  canonicalJson, commitmentHash, score,
} = require("../src/scorer.cjs");

const EPS = 1e-12;
const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < EPS, `${label}: ${actual} != ${expected}`);

function forecast(id, p, overrides = {}) {
  return {
    kind: "forecast",
    forecastId: id,
    version: 1,
    supersedes: null,
    event: `synthetic event ${id}`,
    scope: { repository: "elanmust-GFLOer/gflo-pie", commit: "8d2a9cb68789ecbae2dbed78668d204869ff97e5" },
    deadlineUtc: "2026-12-31T23:59:59Z",
    p,
    baselineP: 0.5,
    sources: ["synthetic"],
    model: { product: "synthetic", promptVersion: "test-v1" },
    counterArguments: ["synthetic counter-argument"],
    resolutionRule: "PASS if the synthetic condition holds at the deadline",
    dependencyGroup: `group-${id}`,
    ...overrides,
  };
}

function resolution(id, outcome) {
  return {
    kind: "resolution",
    forecastId: id,
    outcome,
    evidenceRef: `synthetic://evidence/${id}`,
    resolver: "synthetic-independent-resolver",
    resolvedAt: "2027-01-01T00:00:00Z",
  };
}

test("perfect forecasts score Brier 0", () => {
  const r = score([forecast("aaa-1", 1), forecast("aaa-2", 0)], [resolution("aaa-1", "PASS"), resolution("aaa-2", "FAIL")]);
  assert.equal(r.brier, 0);
  assert.equal(r.nResolved, 2);
});

test("maximally wrong forecasts score Brier 1", () => {
  const r = score([forecast("bbb-1", 0), forecast("bbb-2", 1)], [resolution("bbb-1", "PASS"), resolution("bbb-2", "FAIL")]);
  assert.equal(r.brier, 1);
});

test("p = 0.5 scores 0.25 whatever the outcome", () => {
  const r = score([forecast("ccc-1", 0.5), forecast("ccc-2", 0.5)], [resolution("ccc-1", "PASS"), resolution("ccc-2", "FAIL")]);
  assert.equal(r.brier, 0.25);
  assert.equal(r.brierBaseline, 0.25);
  assert.equal(r.bss, 0);
});

test("BSS against the 0.5 baseline: p = 0.8, y = 1 gives BS 0.04, BSS 0.84", () => {
  const r = score([forecast("ddd-1", 0.8)], [resolution("ddd-1", "PASS")]);
  close(r.brier, 0.04, "brier");
  close(r.brierBaseline, 0.25, "baseline");
  close(r.bss, 0.84, "bss");
});

test("UNRESOLVED is excluded, never counted as 0, and lowers coverage", () => {
  const base = [forecast("eee-1", 0.9), forecast("eee-2", 0.2)];
  const res = [resolution("eee-1", "PASS"), resolution("eee-2", "FAIL")];
  const without = score(base, res);
  const withUnresolved = score([...base, forecast("eee-3", 0.9)], [...res, resolution("eee-3", "UNRESOLVED")]);
  assert.equal(withUnresolved.brier, without.brier);
  assert.equal(withUnresolved.nUnresolved, 1);
  assert.equal(withUnresolved.nResolved, 2);
  close(withUnresolved.resolutionCoverage, 2 / 3, "coverage");
});

test("a forecast without a resolution is pending, not resolved and not 0", () => {
  const r = score([forecast("fff-1", 0.7), forecast("fff-2", 0.7)], [resolution("fff-1", "PASS")]);
  assert.equal(r.nPending, 1);
  assert.equal(r.nResolved, 1);
  close(r.brier, 0.09, "brier");
  assert.equal(r.resolutionCoverage, 0.5);
});

test("abstention (p = null) is counted and excluded from the score", () => {
  const r = score([forecast("ggg-1", null), forecast("ggg-2", 1)], [resolution("ggg-1", "PASS"), resolution("ggg-2", "PASS")]);
  assert.equal(r.nAbstained, 1);
  assert.equal(r.nForecasts, 1);
  assert.equal(r.forecastCoverage, 0.5);
  assert.equal(r.brier, 0);
});

test("invalid p is rejected", () => {
  for (const bad of [-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY, "0.5", true]) {
    assert.throws(() => validateForecast(forecast("hhh-1", bad)), (e) => e.code === "INVALID_P", `p = ${String(bad)}`);
  }
  const missing = forecast("hhh-2", 0.5);
  delete missing.p;
  assert.throws(() => validateForecast(missing), (e) => e.code === "MISSING_FIELD");
  assert.throws(() => validateForecast(forecast("hhh-3", 0.5, { baselineP: 2 })), (e) => e.code === "INVALID_BASELINE_P");
});

test("a zero baseline Brier makes BSS undefined (null), not infinite", () => {
  const r = score(
    [forecast("iii-1", 0.6, { baselineP: 1 }), forecast("iii-2", 0.3, { baselineP: 0 })],
    [resolution("iii-1", "PASS"), resolution("iii-2", "FAIL")],
  );
  assert.equal(r.brierBaseline, 0);
  assert.equal(r.bss, null);
});

test("duplicate forecast IDs, duplicate resolutions and unknown IDs are rejected", () => {
  assert.throws(() => score([forecast("jjj-1", 0.5), forecast("jjj-1", 0.6)], []), (e) => e.code === "DUPLICATE_FORECAST_ID");
  assert.throws(() => score([forecast("jjj-2", 0.5)], [resolution("jjj-2", "PASS"), resolution("jjj-2", "FAIL")]), (e) => e.code === "DUPLICATE_RESOLUTION");
  assert.throws(() => score([forecast("jjj-3", 0.5)], [resolution("jjj-9", "PASS")]), (e) => e.code === "UNKNOWN_FORECAST_ID");
});

test("an empty set has no score (null), not a perfect score", () => {
  const r = score([], []);
  assert.equal(r.brier, null);
  assert.equal(r.bss, null);
  assert.equal(r.forecastCoverage, null);
  assert.equal(r.resolutionCoverage, null);
  assert.equal(r.nRecords, 0);
});

test("output is deterministic and independent of input order", () => {
  const fs1 = [forecast("kkk-1", 0.1), forecast("kkk-2", 0.35), forecast("kkk-3", 0.77), forecast("kkk-4", 0.93)];
  const rs1 = [resolution("kkk-1", "FAIL"), resolution("kkk-2", "PASS"), resolution("kkk-3", "PASS"), resolution("kkk-4", "FAIL")];
  const a = score(fs1, rs1);
  const b = score([...fs1].reverse(), [...rs1].reverse());
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(a), JSON.stringify(score(fs1, rs1)));
});

test("calibration bins and dependency groups are reported", () => {
  const r = score(
    [forecast("lll-1", 0.85, { dependencyGroup: "g1" }), forecast("lll-2", 0.15, { dependencyGroup: "g1" }), forecast("lll-3", 0.5, { dependencyGroup: "g2" })],
    [resolution("lll-1", "PASS"), resolution("lll-2", "FAIL"), resolution("lll-3", "UNRESOLVED")],
  );
  assert.equal(r.calibration.length, 10);
  assert.deepEqual(r.calibration[8], { lower: 0.8, upper: 0.9, n: 1, meanP: 0.85, observedRate: 1 });
  assert.deepEqual(r.calibration[1], { lower: 0.1, upper: 0.2, n: 1, meanP: 0.15, observedRate: 0 });
  assert.equal(r.calibration[5].n, 0);
  assert.equal(r.calibration[5].meanP, null);
  assert.equal(r.nDependencyGroups, 2);
  assert.equal(r.nResolvedDependencyGroups, 1);
  const edge = score([forecast("lll-4", 1)], [resolution("lll-4", "PASS")]);
  assert.equal(edge.calibration[9].n, 1, "p = 1 falls in the last bin");
});

test("resolutions are validated", () => {
  assert.throws(() => validateResolution({ ...resolution("mmm-1", "PASS"), outcome: "MAYBE" }), (e) => e.code === "INVALID_OUTCOME");
  assert.throws(() => validateResolution({ ...resolution("mmm-1", "PASS"), extra: 1 }), (e) => e.code === "UNKNOWN_FIELD");
  assert.throws(() => validateResolution({ ...resolution("mmm-1", "PASS"), resolvedAt: "2027-01-01" }), (e) => e.code === "INVALID_FIELD");
});

test("an outcome given as an array cannot enter scoring or a commitment", () => {
  for (const outcome of ["PASS", "FAIL", "UNRESOLVED"]) {
    const bad = { ...resolution("qqq-1", outcome), outcome: [outcome] };
    assert.throws(() => validateResolution(bad), (e) => e.code === "INVALID_OUTCOME", `[${outcome}]`);
    assert.throws(() => commitmentHash(bad), (e) => e.code === "INVALID_OUTCOME", `commitmentHash [${outcome}]`);
    assert.throws(() => score([forecast("qqq-1", 0.8)], [bad]), (e) => e.code === "INVALID_OUTCOME", `score [${outcome}]`);
  }
});

test("versions: version 1 supersedes nothing, later versions name a commitment hash", () => {
  assert.throws(() => validateForecast(forecast("nnn-1", 0.5, { supersedes: "0x" + "a".repeat(64) })), (e) => e.code === "INVALID_SUPERSEDES");
  assert.throws(() => validateForecast(forecast("nnn-1", 0.5, { version: 2 })), (e) => e.code === "INVALID_SUPERSEDES");
  const v1 = forecast("nnn-1", 0.5);
  const v2 = forecast("nnn-1", 0.6, { version: 2, supersedes: commitmentHash(v1) });
  assert.equal(validateForecast(v2), v2);
});

test("commitment hash: stable under key order, changes with any field", () => {
  const f = forecast("ooo-1", 0.42);
  const reordered = Object.fromEntries(Object.entries(f).reverse());
  assert.equal(commitmentHash(f), commitmentHash(reordered));
  assert.match(commitmentHash(f), /^0x[0-9a-f]{64}$/);
  assert.notEqual(commitmentHash(f), commitmentHash({ ...f, p: 0.43 }));
  assert.notEqual(commitmentHash(f), commitmentHash({ ...f, deadlineUtc: "2027-01-01T00:00:00Z" }));
  assert.throws(() => commitmentHash({ ...f, p: 7 }), (e) => e.code === "INVALID_P");
});

test("canonicalJson matches the project canonical() on integer-only data and also handles fractions", () => {
  const { canonical } = require(path.join(__dirname, "..", "..", "..", "tests-redteam5b", "pilot", "evidence-checker.cjs"));
  const sample = { b: [3, { z: "x", a: null }], a: true, c: "ű", n: 0 };
  assert.equal(canonicalJson(sample), canonical(sample));
  assert.throws(() => canonical({ p: 0.8 }), "the project canonical() rejects fractions by design");
  assert.equal(canonicalJson({ p: 0.8, q: -0 }), '{"p":0.8,"q":0}');
  assert.throws(() => canonicalJson({ p: Number.NaN }), (e) => e.code === "INVALID_NUMBER");
  assert.throws(() => canonicalJson({ p: undefined }), (e) => e.code === "UNSUPPORTED_VALUE");
});

test("the JSON Schema and the scorer agree on the required fields", () => {
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "schema", "forecast-record-v0.1.schema.json"), "utf8"));
  assert.deepEqual([...schema.$defs.forecast.required].sort(), [...FORECAST_FIELDS].sort());
  assert.deepEqual([...schema.$defs.resolution.required].sort(), [...RESOLUTION_FIELDS].sort());
  assert.deepEqual(schema.$defs.resolution.properties.outcome.enum, ["PASS", "FAIL", "UNRESOLVED"]);
});

test("timestamps: UTC with Z only, and the schema says exactly the same", () => {
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "schema", "forecast-record-v0.1.schema.json"), "utf8"));
  assert.equal(schema.$defs.dateTime.pattern, UTC_PATTERN, "schema pattern and scorer pattern must be identical");
  for (const ok of ["2027-01-01T00:00:00Z", "2027-01-01T00:00:00.123Z"]) {
    assert.equal(validateResolution({ ...resolution("ppp-1", "PASS"), resolvedAt: ok }).resolvedAt, ok);
  }
  for (const bad of ["2027-01-01T00:00:00+00:00", "2027-01-01T02:00:00+02:00", "2027-01-01T00:00:00z", "2027-01-01 00:00:00Z"]) {
    assert.throws(() => validateResolution({ ...resolution("ppp-1", "PASS"), resolvedAt: bad }), (e) => e.code === "INVALID_FIELD", bad);
    assert.throws(() => validateForecast(forecast("ppp-2", 0.5, { deadlineUtc: bad })), (e) => e.code === "INVALID_FIELD", bad);
  }
});
