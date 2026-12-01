"use strict";
// EA-FL-001-C — the outcome digest: the facts of one resolved forecast, computed by machine.
//
// Deterministic and recomputable: the same forecast chain, resolution and evidence log always
// give the same digest, and its commitment is sha256 over canonical JSON. A lesson names this
// commitment, so a lesson cannot state other facts than the evidence shows.
//
// It reads the evidence log for knowledge, not for the score: the counters of the summary,
// the exit code the run procedure appends (EA_RUN_EXIT_CODE=<n>), the titles and first error
// lines of failing cases, and the first error line of a run that stopped before its summary.
// Negative outcomes carry the most information, so they are described in the most detail.
const crypto = require("node:crypto");
const { canonicalJson } = require("./scorer.cjs");
const { summaryCounts } = require("./scorer-v2.cjs");

const DIGEST_VERSION = "ea-outcome-digest/v0.1";
const MAX_CASES = 50;
const MAX_TEXT = 300;

// GitHub Actions log lines start with a timestamp; the content follows one space.
const stripPrefix = (line) => line.replace(/^\d{4}-\d{2}-\d{2}T\S*Z\s/, "");
const clip = (text) => (text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text);
const linesOf = (text) => text.split(/\r?\n/).map(stripPrefix);

// The exit code the run procedure appends. Exactly one such line, or none counts.
function exitCode(text) {
  const found = linesOf(text).map((l) => /^EA_RUN_EXIT_CODE=(\d{1,3})\s*$/.exec(l)).filter(Boolean);
  return found.length === 1 ? Number(found[0][1]) : null;
}

const ERROR_LINE = /(?:\b[A-Z][A-Za-z]*Error\b|\bError\b|\bERR!|\bHH\d{3}\b|\bException\b)/;

function firstErrorLine(text) {
  const line = linesOf(text).find((l) => ERROR_LINE.test(l));
  return line === undefined ? null : clip(line.trim());
}

// mocha: the numbered blocks after the "N failing" line, for example
//   1) BridgeWorker
//        reports results:
//      AssertionError: expected 1 to equal 2
function mochaFailures(lines) {
  const start = lines.findIndex((l) => /^\s*\d+ failing\b/.test(l));
  if (start < 0) return [];
  const out = [];
  for (let i = start + 1; i < lines.length && out.length < MAX_CASES; i++) {
    const m = /^\s*\d+\) (.*)$/.exec(lines[i]);
    if (!m) continue;
    const parts = [m[1].trim()];
    let j = i;
    while (!parts[parts.length - 1].endsWith(":") && j + 1 < lines.length && j - i < 6) {
      j++;
      const t = lines[j].trim();
      if (t) parts.push(t);
    }
    if (!parts[parts.length - 1].endsWith(":")) continue;
    let error = null;
    for (let k = j + 1; k < lines.length && k <= j + 5; k++) {
      const t = lines[k].trim();
      if (t) { error = clip(t); break; }
    }
    out.push({ title: clip(parts.join(" › ").replace(/:$/, "")), firstErrorLine: error });
    i = j;
  }
  return out;
}

// node:test: TAP "not ok N - title" with its "error:" line, and the spec reporter's "✖ title".
function tapFailures(lines) {
  const out = [];
  const seen = new Set();
  const add = (title, error) => {
    if (seen.has(title) || out.length >= MAX_CASES) return;
    seen.add(title);
    out.push({ title: clip(title), firstErrorLine: error === null ? null : clip(error) });
  };
  for (let i = 0; i < lines.length; i++) {
    const tap = /^\s*not ok \d+ - (.+?)(?:\s+#.*)?$/.exec(lines[i]);
    const spec = /^\s*✖ (.+?)(?: \([\d.]+m?s\))?$/.exec(lines[i]);
    if (!tap && !spec) continue;
    let error = null;
    for (let k = i + 1; k < lines.length && k <= i + 25; k++) {
      if (/^\s*(?:not )?ok \d+ /.test(lines[k]) || /^\s*[✖✔] /.test(lines[k])) break;
      const e = /^\s*error: (.*)$/.exec(lines[k]);
      if (e) { error = e[1].replace(/^'(.*)'$/, "$1").trim(); break; }
      if (spec && ERROR_LINE.test(lines[k])) { error = lines[k].trim(); break; }
    }
    add((tap || spec)[1].trim(), error);
  }
  return out;
}

function category(resolution, detail, summary) {
  if (resolution.outcome === "UNRESOLVED") return "RUN_NOT_POSSIBLE";
  if (detail.verification === "JUDGMENT_UNVERIFIED") return "JUDGMENT_ONLY";
  if (detail.verification === "MISMATCH") return "RESOLVER_MISMATCH";
  if (detail.verification === "UNVERIFIABLE") return "EVIDENCE_GAP";
  if (resolution.outcome === "PASS") return "CONFIRMED";
  return summary === null ? "CRASH_BEFORE_SUMMARY" : "DEFECT_SIGNAL";
}

// chain: the forecast versions in order; head: the commitment of the last version;
// detail: the per-forecast entry of the score; evidenceText: the log, or null when it is
// missing or does not match its pinned sha256.
function buildDigest({ chain, head, resolution, resolutionCommitment, detail, evidenceText }) {
  const first = chain[0];
  const check = first.resolutionRule.check;
  let evidence = null;
  let summary = null;
  if (evidenceText !== null && check !== null) {
    summary = summaryCounts(check, evidenceText);
    const lines = linesOf(evidenceText);
    evidence = {
      summary,
      exitCode: exitCode(evidenceText),
      failingCases: check.type === "MOCHA_SUMMARY" ? mochaFailures(lines) : tapFailures(lines),
      firstErrorLine: summary === null ? firstErrorLine(evidenceText) : null,
    };
  }
  const y = resolution.outcome === "PASS" ? 1 : resolution.outcome === "FAIL" ? 0 : null;
  const scored = detail.status === "SCORED" ? chain[detail.scoredVersion - 1] : null;
  const squaredError = scored ? (scored.p - y) ** 2 : null;
  return {
    digestVersion: DIGEST_VERSION,
    forecastId: first.forecastId,
    forecastCommitment: head,
    resolutionCommitment,
    referenceClass: first.referenceClass,
    outcome: resolution.outcome,
    unresolvedReason: resolution.unresolvedReason,
    verification: detail.verification,
    timing: detail.timing,
    status: detail.status,
    scoredVersion: detail.scoredVersion,
    category: category(resolution, detail, summary),
    evidence,
    squaredError,
    firstVersionSquaredError: scored && first.p !== null ? (first.p - y) ** 2 : null,
    errorDirection: scored ? (scored.p > y ? "TOO_HIGH" : scored.p < y ? "TOO_LOW" : "EXACT") : null,
  };
}

function digestCommitment(digest) {
  return "0x" + crypto.createHash("sha256").update(canonicalJson(digest), "utf8").digest("hex");
}

module.exports = { DIGEST_VERSION, exitCode, firstErrorLine, mochaFailures, tapFailures, buildDigest, digestCommitment, stripPrefix };
