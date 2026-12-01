"use strict";
// EA-FL-001-C — scorer v0.3: outcomes become knowledge.
//
// v0.3 keeps every v0.2 rule (version chain, witness timing, recomputed MECHANICAL outcomes)
// through the shared core in src/scorer-v2.cjs, and adds:
// - referenceClass: each forecast names its class from the pinned list before the outcome is
//   known; the class never changes, so outcomes can be counted per class.
// - onCrash: a MECHANICAL check states what a run that stops before its summary means. With
//   FAIL, a log without a summary but with exactly one EA_RUN_EXIT_CODE=<n>, n not 0, is FAIL.
// - unresolvedReason: an UNRESOLVED outcome says why, so a run that was not possible teaches
//   something about the runner or the process.
// - lessons: per resolved forecast, the facts are computed by machine (src/outcome-digest.cjs)
//   and the lesson names their commitment; findings and proposals are written by the EA and
//   approved by the owner's merge. Proposals change nothing by themselves (DESIGN-006 I5, I6).
// - knowledge outputs: digests, lessons, proposals, per-class counts and the forecasts still
//   waiting for a lesson (knowledgeDebt).
//
// Pure and offline like v0.1 and v0.2. v0.1 and v0.2 are unchanged.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const v1 = require("./scorer.cjs");
const v2 = require("./scorer-v2.cjs");
const digests = require("./outcome-digest.cjs");

const { fail, isPlainObject, isText, isTextMax, matches, checkFields, ID_RE, HASH_RE } = v1.internal;
const { canonicalJson } = v1;
const { hasKeys, oneOf, checkActor, lookupEvidence } = v2.internalV2;

const FORECAST_FIELDS_V3 = Object.freeze([...v2.FORECAST_FIELDS_V2, "referenceClass"]);
const RESOLUTION_FIELDS_V3 = Object.freeze([...v2.RESOLUTION_FIELDS_V2, "unresolvedReason"]);
const LESSON_FIELDS = Object.freeze([
  "kind", "forecastId", "version", "supersedes", "resolutionCommitment", "digestCommitment", "findings", "proposals", "author",
]);
const CRASH_RULES = Object.freeze(["FAIL", "UNVERIFIABLE"]);
const UNRESOLVED_REASONS = Object.freeze(["RUN_NOT_STARTED", "RUNNER_NOT_QUALIFIED", "DEADLINE_PASSED", "OTHER"]);
const FINDING_KINDS = Object.freeze([
  "ASSUMPTION_HELD", "ASSUMPTION_FAILED", "DEFECT", "ENVIRONMENT", "EVIDENCE_PROCESS", "RESOLVER", "FORECAST_REASONING",
]);
const PROPOSAL_KINDS = Object.freeze(["KNOWN_ERROR_CASE", "CHECK_RULE", "CAPABILITY", "TEST_GAP", "BASELINE"]);
const IMMUTABLE_FIELDS_V3 = Object.freeze([...v2.IMMUTABLE_FIELDS, "referenceClass"]);
const CLASS_RE = /^[a-z0-9][a-z0-9./-]{2,120}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const LIMITS_V3 = Object.freeze({
  ...v2.LIMITS_V2,
  "finding.text": 1000,
  "proposal.text": 1000,
  "class.description": 300,
  findings: 20,
  proposals: 10,
  classes: 100,
});
const DEFAULT_CLASSES_PATH = path.join(__dirname, "..", "policy", "reference-classes-v0.1.json");

// F01 v0.3: a v0.2 forecast plus referenceClass and the onCrash rule of a MECHANICAL check.
function validateForecastV3(record) {
  checkFields(record, FORECAST_FIELDS_V3, "forecast");
  if (!matches(CLASS_RE, record.referenceClass)) fail("INVALID_REFERENCE_CLASS", String(record.referenceClass));
  const { referenceClass, ...rest } = record;
  const rule = record.resolutionRule;
  if (isPlainObject(rule) && rule.kind === "MECHANICAL" && isPlainObject(rule.check)) {
    if (!oneOf(CRASH_RULES, rule.check.onCrash)) fail("INVALID_RULE", `a v0.3 MECHANICAL check needs onCrash: ${CRASH_RULES.join("|")}`);
    const { onCrash, ...check } = rule.check;
    rest.resolutionRule = { ...rule, check };
  }
  v2.validateForecastV2(rest);
  return record;
}

// F03 v0.3: a v0.2 resolution plus unresolvedReason (required for UNRESOLVED, null otherwise).
function validateResolutionV3(record) {
  checkFields(record, RESOLUTION_FIELDS_V3, "resolution");
  const { unresolvedReason, ...rest } = record;
  v2.validateResolutionV2(rest);
  if (record.outcome === "UNRESOLVED" ? !oneOf(UNRESOLVED_REASONS, unresolvedReason) : unresolvedReason !== null) {
    fail("INVALID_UNRESOLVED_REASON", `UNRESOLVED needs unresolvedReason: ${UNRESOLVED_REASONS.join("|")}; PASS and FAIL need null`);
  }
  return record;
}

function checkEvidenceRef(evidence, label) {
  if (evidence === null) return;
  if (!hasKeys(evidence, ["uri", "sha256"]) || !isTextMax(evidence.uri, v2.LIMITS_V2["evidence.uri"]) || !matches(SHA256_RE, evidence.sha256)) {
    fail("INVALID_FINDING", `${label}.evidence needs exactly { uri, sha256: 64 lower-case hex } or null`);
  }
}

// A lesson: what one resolved forecast taught. Facts by reference, interpretation by the EA.
function validateLesson(record) {
  checkFields(record, LESSON_FIELDS, "lesson");
  if (record.kind !== "lesson") fail("INVALID_KIND", String(record.kind));
  if (!matches(ID_RE, record.forecastId)) fail("INVALID_ID", String(record.forecastId));
  if (!Number.isSafeInteger(record.version) || record.version < 1) fail("INVALID_VERSION", String(record.version));
  if (record.version === 1 ? record.supersedes !== null : !matches(HASH_RE, record.supersedes)) {
    fail("INVALID_SUPERSEDES", "lesson version 1 supersedes nothing (null); later versions name the commitment they replace");
  }
  if (!matches(HASH_RE, record.resolutionCommitment) || !matches(HASH_RE, record.digestCommitment)) {
    fail("INVALID_LESSON", "lesson.resolutionCommitment and lesson.digestCommitment must be 0x + 64 hex");
  }
  if (!Array.isArray(record.findings) || record.findings.length < 1 || record.findings.length > LIMITS_V3.findings) {
    fail("INVALID_FINDING", `lesson.findings needs 1–${LIMITS_V3.findings} findings`);
  }
  record.findings.forEach((f, i) => {
    if (!hasKeys(f, ["kind", "text", "evidence"]) || !oneOf(FINDING_KINDS, f.kind) || !isTextMax(f.text, LIMITS_V3["finding.text"])) {
      fail("INVALID_FINDING", `lesson.findings[${i}] needs exactly { kind: ${FINDING_KINDS.join("|")}, text, evidence }`);
    }
    checkEvidenceRef(f.evidence, `lesson.findings[${i}]`);
  });
  if (!Array.isArray(record.proposals) || record.proposals.length > LIMITS_V3.proposals) {
    fail("INVALID_PROPOSAL", `lesson.proposals needs 0–${LIMITS_V3.proposals} proposals`);
  }
  record.proposals.forEach((p, i) => {
    if (!hasKeys(p, ["kind", "text"]) || !oneOf(PROPOSAL_KINDS, p.kind) || !isTextMax(p.text, LIMITS_V3["proposal.text"])) {
      fail("INVALID_PROPOSAL", `lesson.proposals[${i}] needs exactly { kind: ${PROPOSAL_KINDS.join("|")}, text }`);
    }
  });
  checkActor(record.author, "lesson.author");
  return record;
}

const VALIDATORS_V3 = Object.freeze({
  forecast: validateForecastV3,
  witness: v2.validateWitness,
  resolution: validateResolutionV3,
  lesson: validateLesson,
});

function commitmentHashV3(record) {
  const validate = isPlainObject(record) && Object.prototype.hasOwnProperty.call(VALIDATORS_V3, record.kind) ? VALIDATORS_V3[record.kind] : validateForecastV3;
  validate(record);
  return "0x" + crypto.createHash("sha256").update(canonicalJson(record), "utf8").digest("hex");
}

// The v0.2 outcome, plus the crash rule: no summary, onCrash FAIL and exactly one non-zero
// EA_RUN_EXIT_CODE line make a FAIL. Anything else without a summary stays unknowable.
function deriveOutcomeV3(check, text) {
  const outcome = v2.deriveOutcome(check, text);
  if (outcome !== null) return outcome;
  if (check.onCrash !== "FAIL") return null;
  const code = digests.exitCode(text);
  return code !== null && code !== 0 ? "FAIL" : null;
}

function validateClasses(policy) {
  if (!hasKeys(policy, ["policy", "note", "classes"]) || policy.policy !== "ea-reference-classes/v0.1" || !isText(policy.note) ||
      !Array.isArray(policy.classes) || policy.classes.length < 1 || policy.classes.length > LIMITS_V3.classes) {
    fail("INVALID_POLICY", "reference classes need exactly { policy: ea-reference-classes/v0.1, note, classes: [1–100] }");
  }
  const ids = new Set();
  for (const c of policy.classes) {
    if (!hasKeys(c, ["id", "description"]) || !matches(CLASS_RE, c.id) || !isTextMax(c.description, LIMITS_V3["class.description"]) || ids.has(c.id)) {
      fail("INVALID_POLICY", `reference class ${JSON.stringify(c && c.id)} needs a unique id and a description`);
    }
    ids.add(c.id);
  }
  return policy;
}

function loadClasses(file = DEFAULT_CLASSES_PATH) {
  return validateClasses(JSON.parse(fs.readFileSync(file, "utf8")));
}

const V3_SPEC = Object.freeze({
  validateForecast: validateForecastV3,
  validateWitness: v2.validateWitness,
  validateResolution: validateResolutionV3,
  commitmentHash: commitmentHashV3,
  immutableFields: IMMUTABLE_FIELDS_V3,
  derive: deriveOutcomeV3,
});

function evidenceTextOf(evidence, sha256) {
  const content = lookupEvidence(evidence, sha256);
  if (content === undefined) return null;
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(String(content), "utf8");
  return crypto.createHash("sha256").update(bytes).digest("hex") === sha256 ? bytes.toString("utf8") : null;
}

const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;

// F04 + F05, v0.3. input: { forecasts, witnesses, resolutions, lessons }; options:
// { evidence, policy, classes }. Throws on malformed records, broken chains and lessons that
// do not match the facts (fail-closed).
function scoreV3(input, options = {}) {
  if (!isPlainObject(input) || !["forecasts", "witnesses", "resolutions", "lessons"].every((k) => Array.isArray(input[k]))) {
    fail("INVALID_INPUT", "input needs { forecasts: [], witnesses: [], resolutions: [], lessons: [] }");
  }
  const classes = validateClasses(options.classes === undefined ? loadClasses() : options.classes);
  const classIds = new Set(classes.classes.map((c) => c.id));
  const { report, internals } = v2.scoreCore(
    { forecasts: input.forecasts, witnesses: input.witnesses, resolutions: input.resolutions },
    { evidence: options.evidence, policy: options.policy, protectedWitnessRefs: options.protectedWitnessRefs },
    V3_SPEC,
  );
  const { chains, hashes, resolutionById, details } = internals;
  for (const [id, chain] of chains) {
    if (!classIds.has(chain[0].referenceClass)) fail("UNKNOWN_REFERENCE_CLASS", `${id}: ${chain[0].referenceClass} is not in the pinned list`);
  }
  const detailById = new Map(details.map((d) => [d.forecastId, d]));

  // The facts of every resolved forecast.
  const digestById = new Map();
  for (const id of [...resolutionById.keys()].sort()) {
    const resolution = resolutionById.get(id);
    const list = hashes.get(id);
    const digest = digests.buildDigest({
      chain: chains.get(id),
      head: list[list.length - 1],
      resolution,
      resolutionCommitment: commitmentHashV3(resolution),
      detail: detailById.get(id),
      evidenceText: evidenceTextOf(options.evidence, resolution.evidence.sha256),
    });
    digestById.set(id, { digest, commitment: digests.digestCommitment(digest) });
  }

  // Lessons: append-only chains per forecast, each naming the facts it interprets.
  const lessonChains = new Map();
  for (const record of input.lessons) {
    validateLesson(record);
    if (!lessonChains.has(record.forecastId)) lessonChains.set(record.forecastId, []);
    lessonChains.get(record.forecastId).push(record);
  }
  const lessons = [];
  const proposals = [];
  for (const id of [...lessonChains.keys()].sort()) {
    const chain = lessonChains.get(id).sort((a, b) => a.version - b.version);
    const facts = digestById.get(id);
    if (!facts) fail("LESSON_INCONSISTENT", `${id}: a lesson for a forecast without a resolution`);
    let prev = null;
    chain.forEach((lesson, i) => {
      if (lesson.version !== i + 1) fail("LESSON_INCONSISTENT", `${id}: lesson versions must run 1, 2, 3… (found ${lesson.version})`);
      if (i > 0 && lesson.supersedes !== prev) fail("LESSON_INCONSISTENT", `${id}: lesson version ${lesson.version} does not name the commitment of version ${i}`);
      if (lesson.resolutionCommitment !== facts.digest.resolutionCommitment) fail("LESSON_INCONSISTENT", `${id}: lesson version ${lesson.version} names another resolution`);
      if (lesson.digestCommitment !== facts.commitment) fail("LESSON_INCONSISTENT", `${id}: lesson version ${lesson.version} names other facts than the evidence shows`);
      prev = commitmentHashV3(lesson);
    });
    const current = chain[chain.length - 1];
    lessons.push({
      forecastId: id,
      versions: chain.length,
      category: facts.digest.category,
      findings: current.findings.map((f) => f.kind),
      proposals: current.proposals.length,
    });
    for (const p of current.proposals) proposals.push({ forecastId: id, lessonVersion: current.version, kind: p.kind, text: p.text });
  }

  // Per reference class: what the verified outcomes of this kind of event have been so far.
  const referenceClasses = [...classIds].sort().map((cls) => {
    const ids = [...chains.keys()].filter((id) => chains.get(id)[0].referenceClass === cls);
    const verified = ids.filter((id) => digestById.has(id) && digestById.get(id).digest.verification === "VERIFIED");
    const nPass = verified.filter((id) => resolutionById.get(id).outcome === "PASS").length;
    const scored = ids.filter((id) => detailById.get(id).status === "SCORED").map((id) => digestById.get(id).digest.squaredError);
    return {
      referenceClass: cls,
      nForecasts: ids.length,
      nVerifiedOutcomes: verified.length,
      nPass,
      passRate: verified.length ? nPass / verified.length : null,
      nScored: scored.length,
      brier: scored.length ? mean(scored) : null,
      nLessons: ids.filter((id) => lessonChains.has(id)).length,
    };
  });

  return {
    ...report,
    schemaVersion: "0.3",
    digests: [...digestById.values()].map((d) => ({ ...d.digest, digestCommitment: d.commitment })),
    lessons,
    proposals,
    referenceClasses,
    knowledgeDebt: [...resolutionById.keys()].filter((id) => !lessonChains.has(id)).sort(),
  };
}

module.exports = {
  FORECAST_FIELDS_V3,
  RESOLUTION_FIELDS_V3,
  LESSON_FIELDS,
  CRASH_RULES,
  UNRESOLVED_REASONS,
  FINDING_KINDS,
  PROPOSAL_KINDS,
  IMMUTABLE_FIELDS_V3,
  LIMITS_V3,
  validateForecastV3,
  validateResolutionV3,
  validateLesson,
  validateWitness: v2.validateWitness,
  commitmentHashV3,
  deriveOutcomeV3,
  validateClasses,
  loadClasses,
  scoreV3,
};
