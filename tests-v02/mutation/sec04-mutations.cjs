"use strict";
// P0 SEC-04 mutation gates and baseline reproductions (docs/security/p0-sec04-eas-delegation/README.md).
// Run from tests-v02 after `npm ci`: node mutation/sec04-mutations.cjs   (GFLO_SOLC selects the compiler)
//
// The method of sec01/02/03-mutations.cjs: for each case, fresh sources (prepare-sources.cjs), exact
// textual edits that name their target file under .sources/contracts/ (each must match exactly once in
// its file), compile, then run the named scenarios one by one. Scenario ids: Dnn-Vxx and Gnn from
// test/EASResolvers.sec04-epoch.cjs, R14-Vxx from test/EASResolvers.sec03-regression.cjs. A compile or
// harness failure is an error, never a kill: a scenario counts as failed only when its own assertion
// fails with the expected message. Clean sources and artifacts are restored at the end. Exit 0 only if
// every case behaves as expected.
// The expectations below were written before the first run of this script.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SRC = (name) => path.join(ROOT, ".sources", "contracts", name);
const FILES = { D: "test/EASResolvers.sec04-epoch.cjs", G: "test/EASResolvers.sec04-epoch.cjs", R: "test/EASResolvers.sec03-regression.cjs" };
const ACCEPTED = /Expected transaction to be reverted/;  // an attestation went through: the SEC-04 bug
const NO_REASON = /reverted without a reason/;           // malformed data reverted, but not as InvalidAttestation
const TOOLCHAIN = `solc ${process.env.GFLO_SOLC || "0.8.28"} (GFLO_SOLC)`;

const V01 = "XPAttestationResolverV01.sol", V02 = "XPAttestationResolverV02.sol", AGENT = "AgentXPResolverV01.sol";
const CALL = "        _checkAttesterEpochs(a.data, ruleId, a.attester);\n";
const RULE_CMP = "ruleEpoch != attesterGeneration[ruleId][attester] ||\n            ";
const LEVEL_CMP = " ||\n            levelEpoch != attesterLevelGeneration[attester][_requiredLevel(ruleId)]";
const LEVEL_AT = "attesterLevelGeneration[attester][_requiredLevel(ruleId)]) revert StaleAttesterEpoch();";
const LENGTH5 = "        if (data.length != 5 * 32) revert InvalidAttestation();\n";
const v = (ids, suffix) => ids.map((x) => `${x}-${suffix}`);
const fails = (ids, re) => Object.fromEntries(ids.map((x) => [x, re]));

const baseline = (file, suffix) => ({
  id: `BASELINE-${suffix}`,
  what: `${file.replace(".sol", "")} without the SEC-04 epoch check: the original bug`,
  edits: [[file, CALL, ""]],
  fail: fails(v(["R14", "D02", "D03", "D04", "D05", "D06", "D07", "D09"], suffix), ACCEPTED),
  pass: v(["D01", "D08"], suffix),
});

const CASES = [
  baseline(V01, "V01"),
  baseline(V02, "V02"),
  {
    id: "BASELINE-AGENT",
    what: "AgentXPResolverV01 without the SEC-04 epoch check: the original bug",
    edits: [[AGENT, CALL, ""]],
    fail: fails(["G01", "G02", "G03", "G04"], ACCEPTED),
    pass: [],
  },
  {
    id: "M1",
    what: "V01 skips the ruleEpoch comparison",
    edits: [[V01, RULE_CMP, ""]],
    fail: fails(v(["R14", "D02", "D04", "D07", "D09"], "V01"), ACCEPTED),
    pass: v(["D01", "D03", "D05", "D08"], "V01"),
  },
  {
    id: "M2",
    what: "V01 skips the levelEpoch comparison",
    edits: [[V01, LEVEL_CMP, ""]],
    fail: fails(v(["D03", "D05"], "V01"), ACCEPTED),
    pass: v(["R14", "D02", "D04", "D09"], "V01"),
  },
  {
    id: "M3",
    what: "V01 compares the levelEpoch at level 1, not at the level the rule needs",
    edits: [[V01, LEVEL_AT, "attesterLevelGeneration[attester][1]) revert StaleAttesterEpoch();"]],
    fail: { "D05-V01": ACCEPTED }, // a high-trust signature from before a 2 -> 1 -> 2 drop is accepted
    pass: v(["D01", "D03"], "V01"),
  },
  {
    id: "M4",
    what: "V01 omits the exact-length check of the data",
    edits: [[V01, LENGTH5, ""]],
    fail: { "D06-V01": NO_REASON }, // 3-word data now fails inside abi.decode, not as InvalidAttestation
    pass: v(["D01", "D02"], "V01"),
  },
  {
    id: "M5",
    what: "Agent skips the ruleEpoch comparison",
    edits: [[AGENT, RULE_CMP, ""]],
    fail: { G01: ACCEPTED },
    pass: ["G02", "G04"],
  },
  {
    id: "M6",
    what: "Agent skips the levelEpoch comparison",
    edits: [[AGENT, LEVEL_CMP, ""]],
    fail: fails(["G02", "G04"], ACCEPTED),
    pass: ["G01"],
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
  const file = FILES[id[0]];
  if (!file) throw new Error(`unknown scenario id ${id}`);
  const r = run("npx", ["hardhat", "test", "--no-compile", file, "--grep", `${id}:`]);
  const passing = Number((/(\d+) passing/.exec(r.out) || [])[1] || 0);
  const failing = Number((/(\d+) failing/.exec(r.out) || [])[1] || 0);
  return { ...r, passing, failing };
}

const results = [];
let ok = true;
try {
  for (const c of CASES) {
    freshSources();
    const texts = {};
    for (const [file, from, to] of c.edits) {
      if (!(file in texts)) texts[file] = fs.readFileSync(SRC(file), "utf8");
      const n = texts[file].split(from).length - 1;
      if (n !== 1) throw new Error(`${c.id}: an edit matched ${n} times in ${file}, expected exactly once: ${JSON.stringify(from.slice(0, 80))}`);
      texts[file] = texts[file].replace(from, to);
    }
    for (const [file, text] of Object.entries(texts)) fs.writeFileSync(SRC(file), text);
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
console.log(ok ? "SEC-04 mutation gates: every case behaved as expected." : "SEC-04 mutation gates: FAILED");
process.exit(ok ? 0 : 1);
