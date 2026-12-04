"use strict";
// P0 SEC-01 mutation gates and baseline reproduction (docs/security/p0-sec01-sec02/README.md).
// Run from tests-v02 after `npm ci`: node mutation/sec01-mutations.cjs
//
// For each case: fresh sources (prepare-sources.cjs), exact textual edits to
// .sources/contracts/XPPolicyV03.sol (each edit must match exactly once), compile, then run the named
// B scenarios one by one. A compile or harness failure is an error, never a kill: a scenario counts
// as failed only when its own assertion fails with the expected message. Clean sources and artifacts
// are restored at the end. Exit 0 only if every case behaves as expected.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, ".sources", "contracts", "XPPolicyV03.sol");
const TEST = "test/XPPolicyV03.sec01-regression.cjs";
const SUCCEEDED = /Expected transaction to be reverted/; // the finalize went through: the SEC-01 bug
// A custom error by name or by its 4-byte selector. Hardhat 2.29.2 decodes error names in uncaught
// revert messages only for solc <= 0.8.30, so under 0.8.34 a message may carry the selector instead
// (declared before the first 0.8.34 run: docs/security/toolchain-solc-0.8.34/README.md).
const customError = (name) => new RegExp(`${name}|${require("ethers").id(`${name}()`).slice(0, 10)}`);
const TOOLCHAIN = `solc ${process.env.GFLO_SOLC || "0.8.28"} (GFLO_SOLC)`;
const INVALIDATED = customError("AttestorAuthorizationInvalidated"); // a grant wrongly invalidated

const FINALIZE_CHECK = `        if (!ruleAttestors[grant.ruleId][grant.attestor] ||
            grantAttestorGeneration[claimId] != attestorGeneration[grant.ruleId][grant.attestor]) {
            revert AttestorAuthorizationInvalidated();
        }
`;
const SET_ATTESTOR_BUMP = `        bool previouslyAllowed = ruleAttestors[ruleId][attestor];
        if (previouslyAllowed && !allowed) {
            // Checked uint256 increment: no wraparound or reset on revocation.
            attestorGeneration[ruleId][attestor] += 1;
        }
`;
const SNAPSHOT = "        grantAttestorGeneration[claimId] = attestorGeneration[proof.ruleId][attestor];\n";

const CASES = [
  {
    id: "BASELINE",
    what: "the SEC-01 behaviour removed (declarations kept so the tests can name them): the original bug",
    edits: [[FINALIZE_CHECK, ""], [SET_ATTESTOR_BUMP, ""], [SNAPSHOT, ""]],
    fail: { B01: SUCCEEDED, B02: SUCCEEDED, B05: SUCCEEDED, B07: SUCCEEDED, B08: SUCCEEDED, B14: SUCCEEDED },
    pass: ["B03", "B04", "B09", "B10", "B12", "B15"],
  },
  {
    id: "M1",
    what: "finalize skips the generation comparison",
    edits: [[" ||\n            grantAttestorGeneration[claimId] != attestorGeneration[grant.ruleId][grant.attestor]) {", ") {"]],
    fail: { B02: SUCCEEDED, B08: SUCCEEDED },
    pass: ["B01", "B05", "B07", "B14"],
  },
  {
    id: "M2",
    what: "the generation is not scoped by rule",
    edits: [
      ["attestorGeneration[ruleId][attestor] += 1;", "attestorGeneration[bytes32(0)][attestor] += 1;"],
      ["= attestorGeneration[proof.ruleId][attestor];", "= attestorGeneration[bytes32(0)][attestor];"],
      ["!= attestorGeneration[grant.ruleId][grant.attestor]", "!= attestorGeneration[bytes32(0)][grant.attestor]"],
    ],
    fail: { B05: INVALIDATED, B02: /expected 0 to equal 1/ }, // B02 also reads the per-rule generation
    pass: ["B01", "B07"],
  },
  {
    id: "M3",
    what: "finalize omits the current allowlist check",
    edits: [["if (!ruleAttestors[grant.ruleId][grant.attestor] ||\n            grantAttestorGeneration", "if (grantAttestorGeneration"]],
    fail: {},
    pass: ["ALL"],
    equivalent: "Every true -> false transition of ruleAttestors bumps the generation, so the generation check alone already rejects every grant whose attestor lost authorization: no scenario can tell this mutant apart. The allowlist check stays as defence in depth.",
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
  const args = ["hardhat", "test", "--no-compile", TEST];
  if (id !== "ALL") args.push("--grep", `${id}:`);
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
    for (const [b, expected] of Object.entries(c.fail)) {
      const r = scenario(b);
      const good = r.code !== 0 && r.failing === 1 && r.passing === 0 && expected.test(r.out);
      row.checks.push(`${b} must fail (${expected.source}): ${good ? "yes" : "NO"}`);
      if (!good) { ok = false; row.checks.push(r.out.slice(-1500)); }
    }
    for (const b of c.pass) {
      const r = scenario(b);
      const want = b === "ALL" ? 15 : 1;
      const good = r.code === 0 && r.failing === 0 && r.passing === want;
      row.checks.push(`${b} must pass: ${good ? "yes" : "NO"} (${r.passing} passing, ${r.failing} failing)`);
      if (!good) { ok = false; row.checks.push(r.out.slice(-1500)); }
    }
    row.verdict = c.equivalent ? `EQUIVALENT (documented): ${c.equivalent}` : (row.checks.every((x) => !/: NO/.test(x)) ? "KILLED as expected" : "NOT as expected");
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
console.log(ok ? "SEC-01 mutation gates: every case behaved as expected." : "SEC-01 mutation gates: FAILED");
process.exit(ok ? 0 : 1);
