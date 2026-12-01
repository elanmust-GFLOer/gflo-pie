"use strict";
// EA-FL-001-A — Forecast & Calibration scorer for the GFLO EngineeringAgent (v0.1).
//
// Pure, deterministic and offline: no network, no credentials, no model, no chain access.
// It scores forecasts that were committed before their outcome was known (EA-FL-001 F01–F04).
// It never grants anything: no XP, no tier, no permission. Its output is advisory data.
//
// I11 (DESIGN-006): PIE must never depend on this code. The direction is one-way. EA code may
// read PIE files, PIE code must not reference ea/. test/isolation.test.cjs enforces it.
const crypto = require("node:crypto");

const FORECAST_FIELDS = Object.freeze([
  "kind", "forecastId", "version", "supersedes", "event", "scope", "deadlineUtc",
  "p", "baselineP", "sources", "model", "counterArguments", "resolutionRule", "dependencyGroup",
]);
const RESOLUTION_FIELDS = Object.freeze([
  "kind", "forecastId", "outcome", "evidenceRef", "resolver", "resolvedAt",
]);
const OUTCOMES = Object.freeze({ PASS: 1, FAIL: 0, UNRESOLVED: null });
const ID_RE = /^[a-z0-9][a-z0-9._-]{2,120}$/;
const HASH_RE = /^0x[0-9a-f]{64}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;
// UTC with a literal Z only: one instant has one canonical form, so commitment hashes are
// stable. Hours 00–23, seconds 00–59 (no leap second). The schema's $defs.dateTime.pattern
// is this same expression (tested); calendar validity (no 30 February) is checked below and
// by the schema's date-time format.
const UTC_PATTERN = "^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(\\.\\d{1,9})?Z$";
const UTC_RE = new RegExp(UTC_PATTERN);
// Maximum lengths in Unicode code points, the unit JSON Schema maxLength counts. The schema
// uses the same numbers (tested).
const LIMITS = Object.freeze({
  event: 500,
  resolutionRule: 1000,
  dependencyGroup: 120,
  "model.product": 80,
  "model.promptVersion": 80,
  resolver: 200,
});
const BIN_COUNT = 10;

function fail(code, detail) {
  const error = new Error(detail === undefined ? code : `${code}: ${detail}`);
  error.code = code;
  throw error;
}

const isPlainObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const isProbability = (x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1;
const isText = (x) => typeof x === "string" && x.length > 0;
// RegExp.test converts its argument to a string, so ["a/b"] would pass a pattern check.
const matches = (re, x) => typeof x === "string" && re.test(x);
// Length in code points, not UTF-16 units, so an emoji counts as one character.
const isTextMax = (x, max) => isText(x) && [...x].length <= max;

function isUtc(x) {
  if (typeof x !== "string") return false;
  const m = UTC_RE.exec(x);
  if (!m) return false;
  // Calendar check without Date.UTC's two-digit-year mapping: the day must exist in that month.
  const [year, month, day] = x.slice(0, 10).split("-").map(Number);
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function checkFields(record, allowed, label) {
  if (!isPlainObject(record)) fail("INVALID_RECORD", `${label} must be an object`);
  for (const key of allowed) if (!Object.prototype.hasOwnProperty.call(record, key)) fail("MISSING_FIELD", `${label}.${key}`);
  for (const key of Object.keys(record)) if (!allowed.includes(key)) fail("UNKNOWN_FIELD", `${label}.${key}`);
}

function checkTextList(list, label) {
  if (!Array.isArray(list) || !list.every(isText)) fail("INVALID_FIELD", `${label} must be a list of non-empty strings`);
}

// F01: a forecast record. Throws on the first problem (fail-closed).
function validateForecast(record) {
  checkFields(record, FORECAST_FIELDS, "forecast");
  if (record.kind !== "forecast") fail("INVALID_KIND", String(record.kind));
  if (!matches(ID_RE, record.forecastId)) fail("INVALID_ID", String(record.forecastId));
  if (!Number.isSafeInteger(record.version) || record.version < 1) fail("INVALID_VERSION", String(record.version));
  if (record.version === 1 ? record.supersedes !== null : !matches(HASH_RE, record.supersedes)) {
    fail("INVALID_SUPERSEDES", "version 1 supersedes nothing (null); later versions name the commitmentHash they replace");
  }
  if (!isTextMax(record.event, LIMITS.event)) fail("INVALID_FIELD", `forecast.event (1–${LIMITS.event} characters)`);
  if (!isPlainObject(record.scope) || Object.keys(record.scope).sort().join(",") !== "commit,repository" ||
      !matches(REPO_RE, record.scope.repository) || !matches(COMMIT_RE, record.scope.commit)) {
    fail("INVALID_FIELD", "forecast.scope needs exactly { repository: owner/name, commit: 40-hex }");
  }
  if (!isUtc(record.deadlineUtc)) fail("INVALID_FIELD", "forecast.deadlineUtc must be an ISO date-time in UTC (Z)");
  if (record.p !== null && !isProbability(record.p)) fail("INVALID_P", String(record.p));
  if (!isProbability(record.baselineP)) fail("INVALID_BASELINE_P", String(record.baselineP));
  checkTextList(record.sources, "forecast.sources");
  if (!isPlainObject(record.model) || Object.keys(record.model).sort().join(",") !== "product,promptVersion" ||
      !isTextMax(record.model.product, LIMITS["model.product"]) || !isTextMax(record.model.promptVersion, LIMITS["model.promptVersion"])) {
    fail("INVALID_FIELD", `forecast.model needs exactly { product, promptVersion }, each 1–${LIMITS["model.product"]} characters`);
  }
  checkTextList(record.counterArguments, "forecast.counterArguments");
  if (!isTextMax(record.resolutionRule, LIMITS.resolutionRule)) fail("INVALID_FIELD", `forecast.resolutionRule (1–${LIMITS.resolutionRule} characters)`);
  if (!isTextMax(record.dependencyGroup, LIMITS.dependencyGroup)) fail("INVALID_FIELD", `forecast.dependencyGroup (1–${LIMITS.dependencyGroup} characters)`);
  return record;
}

// F03: an independent resolution of one forecast.
function validateResolution(record) {
  checkFields(record, RESOLUTION_FIELDS, "resolution");
  if (record.kind !== "resolution") fail("INVALID_KIND", String(record.kind));
  if (!matches(ID_RE, record.forecastId)) fail("INVALID_ID", String(record.forecastId));
  // A string first: a property lookup converts its key, so ["PASS"] would match "PASS".
  if (typeof record.outcome !== "string" || !Object.prototype.hasOwnProperty.call(OUTCOMES, record.outcome)) {
    fail("INVALID_OUTCOME", String(record.outcome));
  }
  if (!isText(record.evidenceRef)) fail("INVALID_FIELD", "resolution.evidenceRef");
  if (!isTextMax(record.resolver, LIMITS.resolver)) fail("INVALID_FIELD", `resolution.resolver (1–${LIMITS.resolver} characters)`);
  if (!isUtc(record.resolvedAt)) fail("INVALID_FIELD", "resolution.resolvedAt must be an ISO date-time in UTC (Z)");
  return record;
}

// Canonical JSON for commitments: sorted keys, finite numbers in ECMAScript shortest form
// (the RFC 8785 number format), no undefined. The project's canonical() in
// tests-redteam5b/pilot/evidence-checker.cjs accepts safe integers only, and a probability
// is a fraction, so it cannot be reused here. On integer-only data both produce the same
// bytes (tested).
function canonicalJson(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  switch (typeof value) {
    case "string": return JSON.stringify(value);
    case "boolean": return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) fail("INVALID_NUMBER", String(value));
      return Object.is(value, -0) ? "0" : JSON.stringify(value);
    case "object":
      return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
    default:
      return fail("UNSUPPORTED_VALUE", typeof value);
  }
}

// F02: the commitment of a record, recorded before the outcome is known.
function commitmentHash(record) {
  if (isPlainObject(record) && record.kind === "resolution") validateResolution(record);
  else validateForecast(record);
  return "0x" + crypto.createHash("sha256").update(canonicalJson(record), "utf8").digest("hex");
}

const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;
const ratio = (part, whole) => (whole === 0 ? null : part / whole);

// F04: Brier score, Brier skill score against the pre-registered baseline, coverage,
// abstention, dependency groups and calibration bins.
// Rules: duplicate forecastId, duplicate resolution or a resolution for an unknown forecast
// throws. UNRESOLVED is never counted as 0. With no resolved case, brier and bss are null.
function score(forecasts, resolutions) {
  if (!Array.isArray(forecasts) || !Array.isArray(resolutions)) fail("INVALID_INPUT", "forecasts and resolutions must be arrays");
  const byId = new Map();
  for (const record of forecasts) {
    validateForecast(record);
    if (byId.has(record.forecastId)) fail("DUPLICATE_FORECAST_ID", record.forecastId);
    byId.set(record.forecastId, record);
  }
  const outcomeById = new Map();
  for (const record of resolutions) {
    validateResolution(record);
    if (!byId.has(record.forecastId)) fail("UNKNOWN_FORECAST_ID", record.forecastId);
    if (outcomeById.has(record.forecastId)) fail("DUPLICATE_RESOLUTION", record.forecastId);
    outcomeById.set(record.forecastId, record.outcome);
  }

  // Sorting by forecastId makes the floating-point sums independent of input order.
  const ids = [...byId.keys()].sort();
  const active = ids.map((id) => byId.get(id)).filter((f) => f.p !== null);
  const resolved = [];
  let nUnresolved = 0;
  let nPending = 0;
  for (const f of active) {
    if (!outcomeById.has(f.forecastId)) { nPending++; continue; }
    const y = OUTCOMES[outcomeById.get(f.forecastId)];
    if (y === null) { nUnresolved++; continue; }
    resolved.push({ p: f.p, baselineP: f.baselineP, y, group: f.dependencyGroup });
  }

  const brier = resolved.length ? mean(resolved.map((r) => (r.p - r.y) ** 2)) : null;
  const brierBaseline = resolved.length ? mean(resolved.map((r) => (r.baselineP - r.y) ** 2)) : null;
  const bss = brier === null || brierBaseline === 0 ? null : 1 - brier / brierBaseline;

  const bins = Array.from({ length: BIN_COUNT }, (_, i) => ({ lower: i / BIN_COUNT, upper: (i + 1) / BIN_COUNT, n: 0, sumP: 0, sumY: 0 }));
  for (const r of resolved) {
    const bin = bins[Math.min(BIN_COUNT - 1, Math.floor(r.p * BIN_COUNT))];
    bin.n++; bin.sumP += r.p; bin.sumY += r.y;
  }

  return {
    nRecords: byId.size,
    nForecasts: active.length,
    nAbstained: byId.size - active.length,
    nResolved: resolved.length,
    nUnresolved,
    nPending,
    forecastCoverage: ratio(active.length, byId.size),
    resolutionCoverage: ratio(resolved.length, active.length),
    brier,
    brierBaseline,
    bss,
    nDependencyGroups: new Set(active.map((f) => f.dependencyGroup)).size,
    nResolvedDependencyGroups: new Set(resolved.map((r) => r.group)).size,
    calibration: bins.map((b) => ({
      lower: b.lower,
      upper: b.upper,
      n: b.n,
      meanP: b.n ? b.sumP / b.n : null,
      observedRate: b.n ? b.sumY / b.n : null,
    })),
  };
}

module.exports = {
  FORECAST_FIELDS,
  RESOLUTION_FIELDS,
  UTC_PATTERN,
  LIMITS,
  validateForecast,
  validateResolution,
  canonicalJson,
  commitmentHash,
  score,
  // Shared with src/scorer-v2.cjs; not part of the v0.1 API.
  internal: Object.freeze({
    fail, isPlainObject, isProbability, isText, isTextMax, matches, isUtc,
    checkFields, checkTextList, ID_RE, HASH_RE, REPO_RE, COMMIT_RE, BIN_COUNT, OUTCOMES,
  }),
};
