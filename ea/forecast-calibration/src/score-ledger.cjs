#!/usr/bin/env node
"use strict";
// Scores the forecast ledger as it stands on main (EA-FL-001, ledger/README.md).
//
// Everything is read from the given main ref, not from the working tree: the forecast
// versions, the resolutions, the evidence logs and the pinned policy. Witnesses come from
// git (src/git-witness.cjs). Anyone with a full clone can re-run it and get the same
// report; that re-run is the independent check.
//
// Fail-closed rules:
// - a ledger file in the wrong place, or whose name does not match its content, throws;
// - a record file deleted, changed or replaced anywhere in main's first-parent history throws,
//   and so does a version file whose content differs from its witness (the ledger is append-only);
// - a forecast without a valid witness is reported in issues[] and scored as UNWITNESSED;
// - an evidence file is keyed by the sha256 of its bytes, never by its name.
//
// Offline: it runs the local git binary only. No network, no credentials, no model.
const crypto = require("node:crypto");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { gitMergeWitness, MAIN_REFS } = require("./git-witness.cjs");
const v2 = require("./scorer-v2.cjs");

const DEFAULT_LEDGER = "ea/forecast-calibration/ledger";
const DEFAULT_POLICY = "ea/forecast-calibration/policy/forecast-policy-v0.1.json";
const VERSION_FILE = /^v([1-9]\d{0,15})\.json$/;
const EVIDENCE_FILE = /^([0-9a-f]{64})\.log$/;

function fail(code, detail) {
  const error = new Error(`${code}: ${detail}`);
  error.code = code;
  throw error;
}

const git = (repoDir, args, encoding = "utf8") =>
  execFileSync("git", args, { cwd: repoDir, encoding, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
const show = (repoDir, ref, file, encoding) => git(repoDir, ["show", `${ref}:${file}`], encoding);
const parse = (text, file) => {
  try {
    return JSON.parse(text);
  } catch {
    return fail("LEDGER_LAYOUT", `${file} is not valid JSON`);
  }
};

function scoreLedger({ repoDir, ref = "main", ledgerDir = DEFAULT_LEDGER, policyFile = DEFAULT_POLICY } = {}) {
  if (!MAIN_REFS.includes(ref)) fail("INVALID_REF", `the ledger is scored on main only (${MAIN_REFS.join(", ")}), not ${String(ref)}`);
  const refCommit = git(repoDir, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  // Append-only over the whole history: no record file (anything below a forecast folder)
  // may ever have been deleted, modified or replaced on main. Scoring only the current tree
  // would let a deleted forecast or resolution vanish from the statistics without a trace.
  const removed = git(repoDir, ["log", "--first-parent", "--no-renames", "--diff-filter=DMT", "--name-only", "--format=", ref, "--", ledgerDir])
    .split("\n").filter(Boolean)
    .filter((file) => path.posix.relative(ledgerDir, file).split("/").length > 1);
  if (removed.length) fail("LEDGER_TAMPERED", `ledger records were deleted or changed on ${ref}: ${[...new Set(removed)].sort().join(", ")}`);
  const policy = v2.validatePolicy(parse(show(repoDir, ref, policyFile), policyFile));
  const files = git(repoDir, ["ls-tree", "-r", "--name-only", ref, "--", ledgerDir]).split("\n").filter(Boolean);

  const forecasts = [];
  const witnesses = [];
  const resolutions = [];
  const evidence = new Map();
  const issues = [];
  for (const file of files.sort()) {
    const rel = path.posix.relative(ledgerDir, file);
    const parts = rel.split("/");
    if (parts.length === 1) continue; // README.md and other top-level notes
    const [forecastId, name, extra] = parts;
    if (parts.length === 2 && VERSION_FILE.test(name)) {
      const record = parse(show(repoDir, ref, file), file);
      v2.validateForecastV2(record);
      if (record.forecastId !== forecastId || `v${record.version}.json` !== name) {
        fail("LEDGER_LAYOUT", `${file} holds ${record.forecastId} version ${record.version}`);
      }
      forecasts.push(record);
      let w;
      try {
        w = gitMergeWitness({ repoDir, file, ref });
      } catch (error) {
        issues.push({ file, code: error.code || "WITNESS_ERROR", detail: error.message });
        continue;
      }
      if (w.commitment !== v2.commitmentHashV2(record)) {
        fail("LEDGER_TAMPERED", `${file} on ${ref} differs from the version witnessed in ${w.ref}`);
      }
      witnesses.push(w);
    } else if (parts.length === 2 && name === "resolution.json") {
      const record = parse(show(repoDir, ref, file), file);
      v2.validateResolutionV2(record);
      if (record.forecastId !== forecastId) fail("LEDGER_LAYOUT", `${file} resolves ${record.forecastId}`);
      resolutions.push(record);
    } else if (parts.length === 3 && name === "evidence" && EVIDENCE_FILE.test(extra)) {
      const bytes = show(repoDir, ref, file, "buffer");
      const sha = crypto.createHash("sha256").update(bytes).digest("hex");
      if (sha !== EVIDENCE_FILE.exec(extra)[1]) issues.push({ file, code: "EVIDENCE_NAME_MISMATCH", detail: `its bytes hash to ${sha}` });
      evidence.set(sha, bytes);
    } else {
      fail("LEDGER_LAYOUT", `${file} is not a v<N>.json, resolution.json or evidence/<sha256>.log`);
    }
  }

  const report = v2.scoreV2({ forecasts, witnesses, resolutions }, { evidence, policy });
  return { ref, refCommit, ledgerDir, policy: { mainProtected: policy.mainProtected }, witnesses, issues, report };
}

function main(argv) {
  const opts = { repoDir: process.cwd() };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined) fail("USAGE", `${flag} needs a value`);
    if (flag === "--repo") opts.repoDir = path.resolve(value);
    else if (flag === "--ref") opts.ref = value;
    else if (flag === "--ledger") opts.ledgerDir = value;
    else if (flag === "--policy") opts.policyFile = value;
    else fail("USAGE", `unknown option ${flag}; use --repo, --ref, --ledger, --policy`);
  }
  process.stdout.write(JSON.stringify(scoreLedger(opts), null, 2) + "\n");
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { DEFAULT_LEDGER, DEFAULT_POLICY, scoreLedger };
