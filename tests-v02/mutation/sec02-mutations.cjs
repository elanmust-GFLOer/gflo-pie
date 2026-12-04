"use strict";
// P0 SEC-02 mutation gates and baseline reproduction (docs/security/p0-sec01-sec02/SEC-02-DESIGN.md).
// Run from tests-v02 after `npm ci`: node mutation/sec02-mutations.cjs
//
// The same method as sec01-mutations.cjs: for each case, fresh sources (prepare-sources.cjs), exact
// textual edits to .sources/contracts/XPPolicyV03.sol (each edit must match exactly once), compile,
// then run the named scenarios one by one. A compile or harness failure is an error, never a kill: a
// scenario counts as failed only when its own assertion fails with the expected message. Scenario ids:
// GATE is the SEC-02 release gate, Bnn the SEC-01 regression file, Enn the SEC-02 epoch file. Clean
// sources and artifacts are restored at the end. Exit 0 only if every case behaves as expected.
// The expectations below were written before the first run of this script.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, ".sources", "contracts", "XPPolicyV03.sol");
const FILES = {
  GATE: "release-gate/XPPolicyV03.sec02-gate.cjs",
  B: "test/XPPolicyV03.sec01-regression.cjs",
  E: "test/XPPolicyV03.sec02-epoch.cjs",
};
const ACCEPTED = /Expected transaction to be reverted/;   // a submit went through: the SEC-02 bug
// A custom error by name or by its 4-byte selector. Hardhat 2.29.2 decodes error names in uncaught
// revert messages only for solc <= 0.8.30, so under 0.8.34 a message may carry the selector instead
// (declared before the first 0.8.34 run: docs/security/toolchain-solc-0.8.34/README.md).
const customError = (name) => new RegExp(`${name}|${require("ethers").id(`${name}()`).slice(0, 10)}`);
const TOOLCHAIN = `solc ${process.env.GFLO_SOLC || "0.8.28"} (GFLO_SOLC)`;
const STALE = customError("StaleAttestorEpoch");             // a valid signature wrongly rejected as stale
// proofDigest is not the EIP-712 v2 hash (E06's first assertion). Chai shortens long hex strings in
// the message with an ellipsis; the first run's pattern required the full 64 digits and missed it.
const DIGEST = /AssertionError: expected '0x[0-9a-f]+…?' to equal '0x[0-9a-f]+…?'/;

const EPOCH_CHECK = "        if(proof.attestorEpoch != attestorGeneration[proof.ruleId][attestor]) revert StaleAttestorEpoch();\n";

const CASES = [
  {
    id: "BASELINE",
    what: "the epoch check removed from submit: the original SEC-02 bug",
    edits: [[EPOCH_CHECK, ""]],
    fail: { GATE: ACCEPTED, B11: ACCEPTED, E03: ACCEPTED, E04: ACCEPTED, E08: ACCEPTED },
    pass: ["E01", "E02", "E05", "E06", "E07", "E09"],
  },
  {
    id: "M1",
    what: "the epoch is not scoped by rule (one epoch per attestor across all rules)",
    edits: [
      ["attestorGeneration[ruleId][attestor] += 1;", "attestorGeneration[bytes32(0)][attestor] += 1;"],
      ["= attestorGeneration[proof.ruleId][attestor];", "= attestorGeneration[bytes32(0)][attestor];"],
      ["!= attestorGeneration[grant.ruleId][grant.attestor]", "!= attestorGeneration[bytes32(0)][grant.attestor]"],
      ["proof.attestorEpoch != attestorGeneration[proof.ruleId][attestor])", "proof.attestorEpoch != attestorGeneration[bytes32(0)][attestor])"],
    ],
    fail: { E04: STALE }, // revoking on rule A wrongly makes rule B's signature stale
    pass: ["GATE"],
  },
  {
    id: "M2",
    what: "the epoch is left out of the signed digest (the typehash still names it)",
    edits: [[",proof.attestorEpoch\n        )));", "\n        )));"]],
    fail: { E05: ACCEPTED, E06: DIGEST }, // a holder rewrites an old signature's epoch and it is accepted
    pass: [],
  },
  {
    id: "M3",
    what: "the EIP-712 domain version stays \"1\"",
    edits: [['EIP712("GFLO XP Evidence","2")', 'EIP712("GFLO XP Evidence","1")']],
    fail: { E06: DIGEST, E02: ACCEPTED }, // the new struct signed in the old domain is accepted
    pass: [],
  },
];

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: `${r.stdout || ""}${r.stderr || ""}` };
}
function freshSources() {
  const r = run(process.execPath, ["prepare-sources.cjs"]);
  if (r.code !== 0) throw new Error(`prepare-sources failed:\n${r.out}`);
}
function compile() {
  const r = run("npx", ["hardhat", "compile", "--quiet"]);
  if (r.code !== 0) throw new Error(`compile failed (a harness error, not a kill):\n${r.out.slice(-2000)}`);
}
function scenario(id) {
  const file = id === "GATE" ? FILES.GATE : FILES[id[0]];
  if (!file) throw new Error(`unknown scenario id ${id}`);
  const args = ["hardhat", "test", "--no-compile", file];
  if (id !== "GATE") args.push("--grep", `${id}:`);
  const r = run("npx", args);
  const passing = Number((/(\d+) passing/.exec(r.out) || [])[1] || 0);
  const failing = Number((/(\d+) failing/.exec(r.out) || [])[1] || 0);
  return { ...r, passing, failing };
}

const results = [];
let ok = true;
try {
  for (const c of CASES) {
    freshSources();
    let text = fs.readFileSync(SRC, "utf8");
    for (const [from, to] of c.edits) {
      const n = text.split(from).length - 1;
      if (n !== 1) throw new Error(`${c.id}: an edit matched ${n} times, expected exactly once: ${JSON.stringify(from.slice(0, 80))}`);
      text = text.replace(from, to);
    }
    fs.writeFileSync(SRC, text);
    compile();
    const row = { id: c.id, what: c.what, checks: [] };
    for (const [s, expected] of Object.entries(c.fail)) {
      const r = scenario(s);
      const good = r.code !== 0 && r.failing === 1 && r.passing === 0 && expected.test(r.out);
      row.checks.push(`${s} must fail (${expected.source}): ${good ? "yes" : "NO"}`);
      if (!good) { ok = false; row.checks.push(r.out.slice(-1500)); }
    }
    for (const s of c.pass) {
      const r = scenario(s);
      const good = r.code === 0 && r.failing === 0 && r.passing === 1;
      row.checks.push(`${s} must pass: ${good ? "yes" : "NO"} (${r.passing} passing, ${r.failing} failing)`);
      if (!good) { ok = false; row.checks.push(r.out.slice(-1500)); }
    }
    row.verdict = row.checks.every((x) => !/: NO/.test(x)) ? "KILLED as expected" : "NOT as expected";
    results.push(row);
  }
} catch (error) {
  ok = false;
  results.push({ id: "ERROR", what: error.message, checks: [], verdict: "harness error" });
} finally {
  freshSources();
  try { compile(); } catch (error) { ok = false; results.push({ id: "RESTORE", what: error.message, checks: [], verdict: "harness error" }); }
}
for (const r of results) {
  console.log(`== ${r.id}: ${r.what}`);
  for (const c of r.checks) console.log(`   ${c}`);
  console.log(`   => ${r.verdict}`);
}
console.log(`toolchain: ${TOOLCHAIN}`);
console.log(ok ? "SEC-02 mutation gates: every case behaved as expected." : "SEC-02 mutation gates: FAILED");
process.exit(ok ? 0 : 1);
