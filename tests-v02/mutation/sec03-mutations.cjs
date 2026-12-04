"use strict";
// P0 SEC-03 mutation gates and baseline reproductions (docs/security/p0-sec03-eas-resolvers/README.md).
// Run from tests-v02 after `npm ci`: node mutation/sec03-mutations.cjs
//
// The method of sec01-mutations.cjs and sec02-mutations.cjs, with one difference: every edit names its
// target file under .sources/contracts/ (three resolvers). For each case: fresh sources
// (prepare-sources.cjs), exact textual edits (each must match exactly once in its file), compile, then
// run the named scenarios of test/EASResolvers.sec03-regression.cjs one by one. A compile or harness
// failure is an error, never a kill: a scenario counts as failed only when its own assertion fails
// with the expected message. "ALL-V01" runs every V01 scenario (14). Clean sources and artifacts are
// restored at the end. Exit 0 only if every case behaves as expected.
// The expectations below were written before the first run of this script.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const SRC = (name) => path.join(ROOT, ".sources", "contracts", name);
const TEST = "test/EASResolvers.sec03-regression.cjs";
const ACCEPTED = /Expected transaction to be reverted/; // finalize went through: the SEC-03 bug
// A custom error by name or by its 4-byte selector. Hardhat 2.29.2 decodes error names in uncaught
// revert messages only for solc <= 0.8.30, so under 0.8.34 a message may carry the selector instead
// (declared before the first 0.8.34 run: docs/security/toolchain-solc-0.8.34/README.md).
const customError = (name) => new RegExp(`${name}|${require("ethers").id(`${name}()`).slice(0, 10)}`);
const TOOLCHAIN = `solc ${process.env.GFLO_SOLC || "0.8.28"} (GFLO_SOLC)`;
const INVALIDATED = customError("AttesterAuthorizationInvalidated"); // a grant wrongly invalidated

const V01 = "XPAttestationResolverV01.sol", V02 = "XPAttestationResolverV02.sol", AGENT = "AgentXPResolverV01.sol";
const CHECK = "        if (!_attesterStillAuthorized(uid, grant.ruleId, grant.attester)) revert AttesterAuthorizationInvalidated();\n";
const SNAPSHOT = "        _snapshotAuthorization(a.uid, ruleId, a.attester);\n";
const RULE_BUMP = `        if (ruleAttesters[ruleId][attester] && !allowed) {
            attesterGeneration[ruleId][attester] += 1;
        }
`;
const LEVEL_BUMPS = `        if (previous >= 1 && level < 1) attesterLevelGeneration[attester][1] += 1;
        if (previous >= 2 && level < 2) attesterLevelGeneration[attester][2] += 1;
`;
const BINDING_CHECK = `        if (!binding.isActive(grant.agentId) || binding.getBinding(grant.agentId).epoch != grant.epoch) {
            revert AgentBindingInvalidated();
        }
`;
// The SEC-03 behaviour removed from one resolver (declarations and helpers kept so it compiles).
const baseline = (file) => [[file, CHECK, ""], [file, SNAPSHOT, ""], [file, RULE_BUMP, ""], [file, LEVEL_BUMPS, ""]];
const v = (ids, suffix) => ids.map((x) => `${x}-${suffix}`);
const fails = (ids, re) => Object.fromEntries(ids.map((x) => [x, re]));

const CASES = [
  {
    id: "BASELINE-V01",
    what: "XPAttestationResolverV01 without the SEC-03 behaviour: the original bug",
    edits: baseline(V01),
    fail: fails(v(["R01", "R02", "R04", "R05", "R07", "R09", "R10", "R12"], "V01"), ACCEPTED),
    pass: v(["R03", "R06", "R08", "R11", "R13"], "V01"),
  },
  {
    id: "BASELINE-V02",
    what: "XPAttestationResolverV02 without the SEC-03 behaviour: the original bug",
    edits: baseline(V02),
    fail: fails(v(["R01", "R02", "R04", "R05", "R07", "R09", "R10", "R12"], "V02"), ACCEPTED),
    pass: v(["R03", "R06", "R08", "R11", "R13"], "V02"),
  },
  {
    id: "BASELINE-AGENT",
    what: "AgentXPResolverV01 without the SEC-03 behaviour (attester and binding checks): the original bug",
    edits: [...baseline(AGENT), [AGENT, BINDING_CHECK, ""]],
    fail: fails(["A01", "A02", "A03", "A04"], ACCEPTED),
    pass: ["A05"],
  },
  {
    id: "M1",
    what: "V01 finalize skips the attester-generation comparison",
    edits: [[V01, "            grantAttesterGeneration[uid] == attesterGeneration[ruleId][attester] &&\n", ""]],
    fail: fails(v(["R02", "R10"], "V01"), ACCEPTED),
    pass: v(["R01", "R04", "R05"], "V01"),
  },
  {
    id: "M2",
    what: "V01 level generation not scoped by threshold (one counter for every level drop)",
    edits: [
      [V01, "if (previous >= 2 && level < 2) attesterLevelGeneration[attester][2] += 1;", "if (previous >= 2 && level < 2) attesterLevelGeneration[attester][1] += 1;"],
      [V01, "grantLevelGeneration[uid] = attesterLevelGeneration[attester][_requiredLevel(ruleId)];", "grantLevelGeneration[uid] = attesterLevelGeneration[attester][1];"],
      [V01, "grantLevelGeneration[uid] == attesterLevelGeneration[attester][required];", "grantLevelGeneration[uid] == attesterLevelGeneration[attester][1];"],
    ],
    // R08: a 2 -> 1 drop wrongly invalidates a standard grant. R07 and R09 still see their grants
    // rejected, but they also read the per-threshold generation getters, which this mutant gets wrong
    // (corrected after the first run, which expected R07 and R09 to pass; see the README).
    fail: { "R08-V01": INVALIDATED, "R07-V01": /expected 0 to equal 1/, "R09-V01": /expected 2 to equal 1/ },
    pass: v(["R03"], "V01"),
  },
  {
    id: "M3",
    what: "V01 finalize skips the level-generation comparison",
    edits: [[V01, " &&\n            grantLevelGeneration[uid] == attesterLevelGeneration[attester][required];", ";"]],
    fail: fails(v(["R07", "R09"], "V01"), ACCEPTED),
    pass: v(["R02", "R08"], "V01"),
  },
  {
    id: "M4",
    what: "V01 finalize omits the current allowlist and level checks (generations only)",
    edits: [[V01, "        return ruleAttesters[ruleId][attester] && attesterLevels[attester] >= required &&\n", "        return\n"]],
    fail: {},
    pass: ["ALL-V01"],
    equivalent: "Every removal and every level drop below a threshold bumps a generation, so the generation comparisons alone reject the same grants: no scenario can tell this mutant apart. The current checks stay as defence in depth (as SEC-01's M3).",
  },
  {
    id: "M5",
    what: "Agent finalize skips the binding-epoch comparison",
    edits: [[AGENT, " || binding.getBinding(grant.agentId).epoch != grant.epoch", ""]],
    fail: { A03: ACCEPTED },
    pass: ["A02", "A05"],
  },
  {
    id: "M6",
    what: "Agent finalize skips binding.isActive",
    edits: [[AGENT, "!binding.isActive(grant.agentId) || ", ""]],
    fail: { A02: ACCEPTED },
    pass: ["A03", "A05"],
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
  const grep = id === "ALL-V01" ? "-V01:" : `${id}:`;
  const r = run("npx", ["hardhat", "test", "--no-compile", TEST, "--grep", grep]);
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
      const want = s === "ALL-V01" ? 14 : 1;
      const good = r.code === 0 && r.failing === 0 && r.passing === want;
      row.checks.push(`${s} must pass: ${good ? "yes" : "NO"} (${r.passing} passing, ${r.failing} failing)`);
      if (!good) { ok = false; row.checks.push(r.out.slice(-1500)); }
    }
    const allGood = row.checks.every((x) => !/: NO/.test(x));
    row.verdict = c.equivalent ? (allGood ? `EQUIVALENT (documented): ${c.equivalent}` : "NOT as expected")
      : (allGood ? "KILLED as expected" : "NOT as expected");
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
console.log(ok ? "SEC-03 mutation gates: every case behaved as expected." : "SEC-03 mutation gates: FAILED");
process.exit(ok ? 0 : 1);
