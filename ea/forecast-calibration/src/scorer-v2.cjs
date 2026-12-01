"use strict";
// EA-FL-001-B — Forecast & Calibration scorer v0.2 for the GFLO EngineeringAgent.
//
// v0.2 addresses the v0.1 limits A–C (README, "Known limitations"):
// - C, version chain: every version of a forecast is kept and checked. Versions are
//   contiguous from 1, each names the commitment hash of the one before, and the fields
//   that define the question (event, scope, deadline, baseline, rule, group, forecaster)
//   never change. A resolution names the commitment of the chain head it resolved.
// - A, time: a commitment proves content, not time. A witness record states when a
//   version was seen by an outside party. Only a version witnessed before the outcome
//   became knowable, and by the deadline, is scored. The witness grade is REPORTED_ONLY
//   unless the pinned policy says main cannot be rewritten.
// - B, resolver: a MECHANICAL outcome (a test-summary count) is recomputed from evidence
//   pinned by sha256, so the resolver need not be trusted. JUDGMENT outcomes are reported
//   separately and never enter the headline score. Real-world independence cannot be
//   proven by code; obvious conflicts (same party, operator, sibling agent) are flagged.
//
// Pure and offline like v0.1: no network, no credentials, no model. It grants nothing.
// v0.1 (src/scorer.cjs) is unchanged and keeps its own schema and corpus.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const v1 = require("./scorer.cjs");

const {
  fail, isPlainObject, isProbability, isText, isTextMax, matches, isUtc,
  checkFields, checkTextList, ID_RE, HASH_RE, REPO_RE, COMMIT_RE, BIN_COUNT, OUTCOMES,
} = v1.internal;
const { canonicalJson } = v1;

const FORECAST_FIELDS_V2 = Object.freeze([
  "kind", "forecastId", "version", "supersedes", "event", "scope", "deadlineUtc",
  "p", "baselineP", "sources", "model", "counterArguments", "resolutionRule", "dependencyGroup",
  "forecaster",
]);
const WITNESS_FIELDS = Object.freeze(["kind", "commitment", "type", "ref", "witnessedAt"]);
const RESOLUTION_FIELDS_V2 = Object.freeze([
  "kind", "forecastId", "forecastCommitment", "outcome", "outcomeKnownAt", "evidence", "resolver", "resolvedAt",
]);
// The actor types of the Engineering Activity Receipt (docs/schemas, EAR v0.1).
const ACTOR_TYPES = Object.freeze(["HUMAN", "CODING_AGENT", "ENGINEERING_AGENT", "CI_SYSTEM", "INDEPENDENT_VERIFIER"]);
const RULE_KINDS = Object.freeze(["MECHANICAL", "JUDGMENT"]);
const CHECK_TYPES = Object.freeze(["TAP_SUMMARY", "MOCHA_SUMMARY"]);
const WITNESS_TYPES = Object.freeze(["GIT_MERGE", "REKOR", "RFC3161"]);
// Fields that define the question. A new version may change only p, sources, model and
// counterArguments; anything else is a new forecast.
const IMMUTABLE_FIELDS = Object.freeze([
  "event", "scope", "deadlineUtc", "baselineP", "resolutionRule", "dependencyGroup", "forecaster",
]);
const SHA256_RE = /^[0-9a-f]{64}$/;
const LIMITS_V2 = Object.freeze({
  event: 500,
  dependencyGroup: 120,
  "model.product": 80,
  "model.promptVersion": 80,
  "resolutionRule.text": 1000,
  "actor.id": 200,
  "actor.operator": 200,
  "evidence.uri": 500,
  "witness.ref": 500,
});
const DEFAULT_POLICY_PATH = path.join(__dirname, "..", "policy", "forecast-policy-v0.1.json");

const hasKeys = (x, keys) => isPlainObject(x) && Object.keys(x).sort().join(",") === [...keys].sort().join(",");
const oneOf = (list, x) => typeof x === "string" && list.includes(x);

function checkActor(actor, label) {
  if (!hasKeys(actor, ["type", "id", "operator"]) || !oneOf(ACTOR_TYPES, actor.type) ||
      !isTextMax(actor.id, LIMITS_V2["actor.id"]) ||
      !(actor.operator === null || isTextMax(actor.operator, LIMITS_V2["actor.operator"]))) {
    fail("INVALID_ACTOR", `${label} needs exactly { type: ${ACTOR_TYPES.join("|")}, id, operator: string or null }`);
  }
}

function checkRule(rule) {
  if (!hasKeys(rule, ["kind", "text", "check"]) || !oneOf(RULE_KINDS, rule.kind) ||
      !isTextMax(rule.text, LIMITS_V2["resolutionRule.text"])) {
    fail("INVALID_RULE", "forecast.resolutionRule needs exactly { kind: MECHANICAL|JUDGMENT, text, check }");
  }
  if (rule.kind === "JUDGMENT") {
    if (rule.check !== null) fail("INVALID_RULE", "a JUDGMENT rule has check: null");
    return;
  }
  const c = rule.check;
  if (!hasKeys(c, ["type", "expectedPass"]) || !oneOf(CHECK_TYPES, c.type) ||
      !Number.isSafeInteger(c.expectedPass) || c.expectedPass < 1) {
    fail("INVALID_RULE", `a MECHANICAL rule needs check: { type: ${CHECK_TYPES.join("|")}, expectedPass: integer >= 1 }`);
  }
}

// F01 v0.2: a forecast record.
function validateForecastV2(record) {
  checkFields(record, FORECAST_FIELDS_V2, "forecast");
  if (record.kind !== "forecast") fail("INVALID_KIND", String(record.kind));
  if (!matches(ID_RE, record.forecastId)) fail("INVALID_ID", String(record.forecastId));
  if (!Number.isSafeInteger(record.version) || record.version < 1) fail("INVALID_VERSION", String(record.version));
  if (record.version === 1 ? record.supersedes !== null : !matches(HASH_RE, record.supersedes)) {
    fail("INVALID_SUPERSEDES", "version 1 supersedes nothing (null); later versions name the commitment hash they replace");
  }
  if (!isTextMax(record.event, LIMITS_V2.event)) fail("INVALID_FIELD", `forecast.event (1–${LIMITS_V2.event} characters)`);
  if (!hasKeys(record.scope, ["repository", "commit"]) ||
      !matches(REPO_RE, record.scope.repository) || !matches(COMMIT_RE, record.scope.commit)) {
    fail("INVALID_FIELD", "forecast.scope needs exactly { repository: owner/name, commit: 40-hex }");
  }
  if (!isUtc(record.deadlineUtc)) fail("INVALID_FIELD", "forecast.deadlineUtc must be an ISO date-time in UTC (Z)");
  if (record.p !== null && !isProbability(record.p)) fail("INVALID_P", String(record.p));
  if (!isProbability(record.baselineP)) fail("INVALID_BASELINE_P", String(record.baselineP));
  checkTextList(record.sources, "forecast.sources");
  if (!hasKeys(record.model, ["product", "promptVersion"]) ||
      !isTextMax(record.model.product, LIMITS_V2["model.product"]) ||
      !isTextMax(record.model.promptVersion, LIMITS_V2["model.promptVersion"])) {
    fail("INVALID_FIELD", `forecast.model needs exactly { product, promptVersion }, each 1–${LIMITS_V2["model.product"]} characters`);
  }
  checkTextList(record.counterArguments, "forecast.counterArguments");
  checkRule(record.resolutionRule);
  if (!isTextMax(record.dependencyGroup, LIMITS_V2.dependencyGroup)) fail("INVALID_FIELD", `forecast.dependencyGroup (1–${LIMITS_V2.dependencyGroup} characters)`);
  checkActor(record.forecaster, "forecast.forecaster");
  return record;
}

// A witness: an outside party saw this commitment at this time.
function validateWitness(record) {
  checkFields(record, WITNESS_FIELDS, "witness");
  if (record.kind !== "witness") fail("INVALID_KIND", String(record.kind));
  if (!matches(HASH_RE, record.commitment)) fail("INVALID_WITNESS", "witness.commitment must be 0x + 64 hex");
  if (!oneOf(WITNESS_TYPES, record.type)) fail("INVALID_WITNESS", `witness.type must be ${WITNESS_TYPES.join("|")}`);
  if (!isTextMax(record.ref, LIMITS_V2["witness.ref"])) fail("INVALID_WITNESS", `witness.ref (1–${LIMITS_V2["witness.ref"]} characters)`);
  if (!isUtc(record.witnessedAt)) fail("INVALID_WITNESS", "witness.witnessedAt must be an ISO date-time in UTC (Z)");
  return record;
}

// F03 v0.2: a resolution of one forecast chain.
function validateResolutionV2(record) {
  checkFields(record, RESOLUTION_FIELDS_V2, "resolution");
  if (record.kind !== "resolution") fail("INVALID_KIND", String(record.kind));
  if (!matches(ID_RE, record.forecastId)) fail("INVALID_ID", String(record.forecastId));
  if (!matches(HASH_RE, record.forecastCommitment)) fail("INVALID_FIELD", "resolution.forecastCommitment must be 0x + 64 hex");
  if (typeof record.outcome !== "string" || !Object.prototype.hasOwnProperty.call(OUTCOMES, record.outcome)) {
    fail("INVALID_OUTCOME", String(record.outcome));
  }
  if (!isUtc(record.outcomeKnownAt)) fail("INVALID_FIELD", "resolution.outcomeKnownAt must be an ISO date-time in UTC (Z)");
  if (!hasKeys(record.evidence, ["uri", "sha256"]) || !isTextMax(record.evidence.uri, LIMITS_V2["evidence.uri"]) ||
      !matches(SHA256_RE, record.evidence.sha256)) {
    fail("INVALID_EVIDENCE", "resolution.evidence needs exactly { uri, sha256: 64 lower-case hex }");
  }
  checkActor(record.resolver, "resolution.resolver");
  if (!isUtc(record.resolvedAt)) fail("INVALID_FIELD", "resolution.resolvedAt must be an ISO date-time in UTC (Z)");
  return record;
}

const VALIDATORS = Object.freeze({ forecast: validateForecastV2, witness: validateWitness, resolution: validateResolutionV2 });

// F02 v0.2: the commitment of a v0.2 record.
function commitmentHashV2(record) {
  const validate = isPlainObject(record) && Object.prototype.hasOwnProperty.call(VALIDATORS, record.kind) ? VALIDATORS[record.kind] : validateForecastV2;
  validate(record);
  return "0x" + crypto.createHash("sha256").update(canonicalJson(record), "utf8").digest("hex");
}

// The pinned policy is human-reviewed data, never derived from records (DESIGN-006 I6).
// v0.1: one switch, mainProtected. v0.2 (EA-FL-001-D): the time main became protected and
// main's head at that time; only GIT_MERGE witnesses after that head can be VERIFIED.
const SHA40 = /^[0-9a-f]{40}$/;
function validatePolicy(policy) {
  if (isPlainObject(policy) && policy.policy === "ea-forecast-policy/v0.2") {
    if (!hasKeys(policy, ["policy", "mainProtectedSince", "protectedBaseCommit", "evidence", "note"]) ||
        !isUtc(policy.mainProtectedSince) || typeof policy.protectedBaseCommit !== "string" || !SHA40.test(policy.protectedBaseCommit) ||
        !isText(policy.evidence) || !isText(policy.note)) {
      fail("INVALID_POLICY", "policy v0.2 needs exactly { policy: ea-forecast-policy/v0.2, mainProtectedSince: UTC, protectedBaseCommit: 40 hex, evidence, note }");
    }
    return policy;
  }
  if (!hasKeys(policy, ["policy", "mainProtected", "note"]) || policy.policy !== "ea-forecast-policy/v0.1" ||
      typeof policy.mainProtected !== "boolean" || !isText(policy.note)) {
    fail("INVALID_POLICY", "policy needs exactly { policy: ea-forecast-policy/v0.1, mainProtected: boolean, note } or the v0.2 form");
  }
  return policy;
}

function loadPolicy(file = DEFAULT_POLICY_PATH) {
  return validatePolicy(JSON.parse(fs.readFileSync(file, "utf8")));
}

// A sortable key for a UTC timestamp: the fraction padded to nine digits, so plain string
// order is time order ("…:00Z" and "…:00.5Z" would otherwise sort the wrong way).
function timeKey(utc) {
  return utc.replace(/(?:\.(\d{1,9}))?Z$/, (_, frac = "") => "." + frac.padEnd(9, "0") + "Z");
}

// Reads one summary from a test log. Each counter must appear exactly once; a log with
// two runs in it is ambiguous and proves nothing. An optional leading timestamp (as in
// GitHub Actions logs) is allowed.
const TAP_LINE = /^(?:\S+Z\s+)?[#ℹ] (tests|pass|fail) (\d+)\s*$/;
const MOCHA_PASSING = /^(?:\S+Z\s+)?\s*(\d+) passing\b/;
const MOCHA_FAILING = /^(?:\S+Z\s+)?\s*(\d+) failing\b/;

// The counters of the one summary in a log, or null when there is none or more than one.
function summaryCounts(check, text) {
  const lines = text.split(/\r?\n/);
  if (check.type === "TAP_SUMMARY") {
    const seen = { tests: [], pass: [], fail: [] };
    for (const line of lines) {
      const m = TAP_LINE.exec(line);
      if (m) seen[m[1]].push(Number(m[2]));
    }
    if (seen.tests.length !== 1 || seen.pass.length !== 1 || seen.fail.length !== 1) return null;
    return { tests: seen.tests[0], pass: seen.pass[0], fail: seen.fail[0] };
  }
  const passing = lines.map((l) => MOCHA_PASSING.exec(l)).filter(Boolean);
  const failing = lines.map((l) => MOCHA_FAILING.exec(l)).filter(Boolean);
  if (passing.length !== 1 || failing.length > 1) return null;
  return { passing: Number(passing[0][1]), failing: failing.length ? Number(failing[0][1]) : 0 };
}

function deriveOutcome(check, text) {
  const c = summaryCounts(check, text);
  if (c === null) return null;
  if (check.type === "TAP_SUMMARY") {
    return c.tests === check.expectedPass && c.pass === check.expectedPass && c.fail === 0 ? "PASS" : "FAIL";
  }
  return c.passing === check.expectedPass && c.failing === 0 ? "PASS" : "FAIL";
}

function lookupEvidence(evidence, sha256) {
  if (!evidence) return undefined;
  if (evidence instanceof Map) return evidence.get(sha256);
  return Object.prototype.hasOwnProperty.call(evidence, sha256) ? evidence[sha256] : undefined;
}

// MECHANICAL resolutions are recomputed, not trusted.
function verifyMechanical(resolution, check, evidence, derive = deriveOutcome) {
  const content = lookupEvidence(evidence, resolution.evidence.sha256);
  if (content === undefined) return "UNVERIFIABLE";
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(String(content), "utf8");
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== resolution.evidence.sha256) return "MISMATCH";
  const derived = derive(check, bytes.toString("utf8"));
  if (derived === null) return "UNVERIFIABLE";
  return derived === resolution.outcome ? "VERIFIED" : "MISMATCH";
}

// Obvious conflicts only (DESIGN-003): the same party, the forecaster's operator, a sibling
// agent of the same operator, or an agent the forecaster operates. Real independence
// (Sybil, collusion) is a governance question.
function isConflict(forecaster, resolver) {
  if (resolver.id === forecaster.id) return true;
  if (forecaster.operator !== null && (resolver.id === forecaster.operator || resolver.operator === forecaster.operator)) return true;
  if (resolver.operator !== null && resolver.operator === forecaster.id) return true;
  return false;
}

const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;
const ratio = (part, whole) => (whole === 0 ? null : part / whole);

// The scoring core shared by v0.2 and v0.3. spec names the record rules of one version:
// { validateForecast, validateWitness, validateResolution, commitmentHash, immutableFields, derive }.
// Throws on malformed records and on broken chains (fail-closed). Returns the report and the
// internals a later version builds on.
function scoreCore(input, options, spec) {
  if (!isPlainObject(input) || !["forecasts", "witnesses", "resolutions"].every((k) => Array.isArray(input[k]))) {
    fail("INVALID_INPUT", "input needs { forecasts: [], witnesses: [], resolutions: [] }");
  }
  const policy = validatePolicy(options.policy === undefined ? loadPolicy() : options.policy);

  // Chains.
  const chains = new Map();
  for (const record of input.forecasts) {
    spec.validateForecast(record);
    if (!chains.has(record.forecastId)) chains.set(record.forecastId, []);
    chains.get(record.forecastId).push(record);
  }
  const owner = new Map(); // commitment -> { forecastId, index }
  const hashes = new Map(); // forecastId -> [commitment per version]
  for (const [id, chain] of chains) {
    chain.sort((a, b) => a.version - b.version);
    if (chain[0].version !== 1) fail("ORPHAN_VERSION", `${id}: the chain starts at version ${chain[0].version}`);
    const list = [];
    for (let i = 0; i < chain.length; i++) {
      if (i > 0) {
        if (chain[i].version === chain[i - 1].version) fail("VERSION_FORK", `${id}: two records for version ${chain[i].version}`);
        if (chain[i].version !== chain[i - 1].version + 1) fail("VERSION_GAP", `${id}: version ${chain[i - 1].version + 1} is missing`);
        if (chain[i].supersedes !== list[i - 1]) fail("BROKEN_CHAIN", `${id}: version ${chain[i].version} does not name the commitment of version ${chain[i - 1].version}`);
        for (const field of spec.immutableFields) {
          if (canonicalJson(chain[i][field]) !== canonicalJson(chain[0][field])) {
            fail("IMMUTABLE_FIELD_CHANGED", `${id}: version ${chain[i].version} changes ${field}; that is a new forecast`);
          }
        }
      }
      const h = spec.commitmentHash(chain[i]);
      list.push(h);
      owner.set(h, { forecastId: id, index: i });
    }
    hashes.set(id, list);
  }

  // Witnesses: the earliest witness of each commitment counts. At the same instant the
  // stronger grade wins, then type and ref in text order, so the input order never matters.
  // Under policy v0.2 a GIT_MERGE witness is VERIFIED only when the caller, which reads git,
  // names its merge commit as one after the protected base (options.protectedWitnessRefs, a
  // Set) and its date is not before mainProtectedSince. Without that set nothing is VERIFIED.
  const protectedRefs = options.protectedWitnessRefs instanceof Set ? options.protectedWitnessRefs : new Set();
  const witnessGradeOf = (record) => {
    if (record.type !== "GIT_MERGE") return "REPORTED_ONLY";
    if (policy.policy === "ea-forecast-policy/v0.1") return policy.mainProtected ? "VERIFIED" : "REPORTED_ONLY";
    return protectedRefs.has(record.ref) && timeKey(record.witnessedAt) >= timeKey(policy.mainProtectedSince) ? "VERIFIED" : "REPORTED_ONLY";
  };
  const rank = (w) => [w.key, w.grade === "VERIFIED" ? 0 : 1, w.type, w.ref];
  const before = (a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] < rb[i];
    return false;
  };
  const witnessed = new Map(); // commitment -> { key, grade, type, ref }
  for (const record of input.witnesses) {
    spec.validateWitness(record);
    if (!owner.has(record.commitment)) fail("UNKNOWN_COMMITMENT", `witness names ${record.commitment}`);
    const candidate = { key: timeKey(record.witnessedAt), grade: witnessGradeOf(record), type: record.type, ref: record.ref };
    const prev = witnessed.get(record.commitment);
    if (!prev || before(candidate, prev)) witnessed.set(record.commitment, candidate);
  }

  // Resolutions.
  const resolutionById = new Map();
  for (const record of input.resolutions) {
    spec.validateResolution(record);
    if (!chains.has(record.forecastId)) fail("UNKNOWN_FORECAST_ID", record.forecastId);
    if (resolutionById.has(record.forecastId)) fail("DUPLICATE_RESOLUTION", record.forecastId);
    if (timeKey(record.resolvedAt) < timeKey(record.outcomeKnownAt)) fail("INVALID_TIME_ORDER", `${record.forecastId}: resolvedAt is before outcomeKnownAt`);
    const list = hashes.get(record.forecastId);
    if (record.forecastCommitment !== list[list.length - 1]) {
      if (list.includes(record.forecastCommitment)) fail("VERSION_AFTER_RESOLUTION", `${record.forecastId}: a version was added after the resolution`);
      fail("UNKNOWN_COMMITMENT", `${record.forecastId}: the resolution names ${record.forecastCommitment}`);
    }
    resolutionById.set(record.forecastId, record);
  }

  const counts = {
    nPending: 0, nUnresolved: 0, nUnwitnessed: 0, nLate: 0, nAbstained: 0,
    nVerified: 0, nUnverifiable: 0, nMismatch: 0, nJudgment: 0, nConflicts: 0,
  };
  const details = [];
  const headline = [];
  for (const id of [...chains.keys()].sort()) {
    const chain = chains.get(id);
    const list = hashes.get(id);
    const first = chain[0];
    const res = resolutionById.get(id);
    const detail = { forecastId: id, versions: chain.length, scoredVersion: null, timing: null, verification: null, independence: null, witnessGrade: null, status: null };
    details.push(detail);
    if (!res) { counts.nPending++; detail.status = "PENDING"; continue; }

    detail.independence = isConflict(first.forecaster, res.resolver) ? "CONFLICT" : "NO_OBVIOUS_CONFLICT";
    if (detail.independence === "CONFLICT") counts.nConflicts++;

    // A: the latest version witnessed before the outcome was knowable, and by the deadline.
    const known = timeKey(res.outcomeKnownAt);
    const deadline = timeKey(first.deadlineUtc);
    let scoredIndex = -1;
    for (let i = 0; i < chain.length; i++) {
      const w = witnessed.get(list[i]);
      if (w && w.key < known && w.key <= deadline) scoredIndex = i;
    }
    if (scoredIndex >= 0) {
      detail.timing = "IN_TIME";
      detail.scoredVersion = chain[scoredIndex].version;
      detail.witnessGrade = witnessed.get(list[scoredIndex]).grade;
    } else {
      detail.timing = list.some((h) => witnessed.has(h)) ? "LATE" : "UNWITNESSED";
    }

    // B: MECHANICAL outcomes are recomputed; JUDGMENT outcomes are reported apart.
    if (res.outcome === "UNRESOLVED") detail.verification = null;
    else if (first.resolutionRule.kind === "JUDGMENT") detail.verification = "JUDGMENT_UNVERIFIED";
    else detail.verification = verifyMechanical(res, first.resolutionRule.check, options.evidence, spec.derive);

    if (res.outcome === "UNRESOLVED") { counts.nUnresolved++; detail.status = "UNRESOLVED"; continue; }
    if (detail.verification === "JUDGMENT_UNVERIFIED") counts.nJudgment++;
    if (detail.verification === "VERIFIED") counts.nVerified++;
    if (detail.verification === "UNVERIFIABLE") counts.nUnverifiable++;
    if (detail.verification === "MISMATCH") counts.nMismatch++;
    if (detail.timing === "UNWITNESSED") { counts.nUnwitnessed++; detail.status = "UNWITNESSED"; continue; }
    if (detail.timing === "LATE") { counts.nLate++; detail.status = "LATE"; continue; }
    if (detail.verification !== "VERIFIED") { detail.status = detail.verification; continue; }
    const scored = chain[scoredIndex];
    if (scored.p === null) { counts.nAbstained++; detail.status = "ABSTAINED"; continue; }
    detail.status = "SCORED";
    headline.push({ p: scored.p, firstP: first.p, baselineP: first.baselineP, y: OUTCOMES[res.outcome], group: first.dependencyGroup, grade: detail.witnessGrade });
  }

  const brier = headline.length ? mean(headline.map((r) => (r.p - r.y) ** 2)) : null;
  const brierBaseline = headline.length ? mean(headline.map((r) => (r.baselineP - r.y) ** 2)) : null;
  const bss = brier === null || brierBaseline === 0 ? null : 1 - brier / brierBaseline;
  const firstVersion = headline.filter((r) => r.firstP !== null);
  const bins = Array.from({ length: BIN_COUNT }, (_, i) => ({ lower: i / BIN_COUNT, upper: (i + 1) / BIN_COUNT, n: 0, sumP: 0, sumY: 0 }));
  for (const r of headline) {
    const bin = bins[Math.min(BIN_COUNT - 1, Math.floor(r.p * BIN_COUNT))];
    bin.n++; bin.sumP += r.p; bin.sumY += r.y;
  }
  const nVersions = [...chains.values()].reduce((sum, c) => sum + c.length, 0);

  const report = {
    nForecasts: chains.size,
    nVersions,
    nRevised: [...chains.values()].filter((c) => c.length > 1).length,
    nResolutions: resolutionById.size,
    nScored: headline.length,
    ...counts,
    scoredCoverage: ratio(headline.length, chains.size),
    brier,
    brierBaseline,
    bss,
    brierFirstVersion: firstVersion.length ? mean(firstVersion.map((r) => (r.firstP - r.y) ** 2)) : null,
    nFirstVersion: firstVersion.length,
    witnessGrade: headline.length === 0 ? null : headline.every((r) => r.grade === "VERIFIED") ? "VERIFIED" : "REPORTED_ONLY",
    nDependencyGroups: new Set(headline.map((r) => r.group)).size,
    calibration: bins.map((b) => ({
      lower: b.lower,
      upper: b.upper,
      n: b.n,
      meanP: b.n ? b.sumP / b.n : null,
      observedRate: b.n ? b.sumY / b.n : null,
    })),
    forecasts: details,
  };
  return { report, internals: { policy, chains, hashes, witnessed, resolutionById, details } };
}

const V2_SPEC = Object.freeze({
  validateForecast: validateForecastV2,
  validateWitness,
  validateResolution: validateResolutionV2,
  commitmentHash: commitmentHashV2,
  immutableFields: IMMUTABLE_FIELDS,
  derive: deriveOutcome,
});

// F04 v0.2. input: { forecasts, witnesses, resolutions }; options: { evidence, policy, protectedWitnessRefs }.
// Returns the headline score over MECHANICAL, VERIFIED, in-time forecasts, and every exclusion counted.
function scoreV2(input, options = {}) {
  return scoreCore(input, options, V2_SPEC).report;
}

module.exports = {
  FORECAST_FIELDS_V2,
  WITNESS_FIELDS,
  RESOLUTION_FIELDS_V2,
  ACTOR_TYPES,
  RULE_KINDS,
  CHECK_TYPES,
  WITNESS_TYPES,
  IMMUTABLE_FIELDS,
  LIMITS_V2,
  validateForecastV2,
  validateWitness,
  validateResolutionV2,
  commitmentHashV2,
  validatePolicy,
  loadPolicy,
  deriveOutcome,
  summaryCounts,
  verifyMechanical,
  timeKey,
  scoreCore,
  scoreV2,
  // Shared with src/scorer-v3.cjs; not part of the v0.2 API.
  internalV2: Object.freeze({ hasKeys, oneOf, checkActor, lookupEvidence, isConflict }),
};
