#!/usr/bin/env node
"use strict";
// DT-01 dependency traps (docs/security/dependency-traps/README.md).
//
//   node traps/dependency-traps.cjs [--only TR-01,TR-05] [--out <report.json>] [--keep]
//
// A dependency trap takes one dependency away (or changes it) and checks that the result is exactly
// what was declared beforehand: a loud, named failure where the dependency is real, or a pass where
// nothing should depend on it. Every trap runs in a fresh copy of the repository built from
// `git ls-files` (tracked files only, as a CI checkout has them) with the installed node_modules
// symlinked in; the working tree is never touched. Run from tests-v02 after `npm ci` there and in
// tests-redteam5b.
//
// The expectations below were written before the first run of this script. A trap that behaves
// otherwise is a finding: report it, do not bend the expectation to fit.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const REPO = process.env.DT_REPO ? path.resolve(process.env.DT_REPO) : path.resolve(__dirname, "..", "..");
const TMP = process.env.DT_TMPDIR || os.tmpdir();
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const outFile = args.includes("--out") ? path.resolve(args[args.indexOf("--out") + 1])
  : path.join(REPO, "tests-v02", "evidence", "dependency-traps", "report.json");
const keep = args.includes("--keep");

const copies = [];
function cleanCopy({ compilerLock = true } = {}) {
  const dir = fs.mkdtempSync(path.join(TMP, "dt01-"));
  copies.push(dir);
  const listed = spawnSync("git", ["ls-files", "-z"], { cwd: REPO, encoding: "utf8" });
  if (listed.status !== 0) throw new Error("git ls-files failed: " + listed.stderr);
  for (const f of listed.stdout.split("\0").filter(Boolean)) {
    const src = path.join(REPO, f);
    if (!fs.existsSync(src)) continue; // deleted in the working tree
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(src, path.join(dir, f));
  }
  fs.symlinkSync(path.join(REPO, "tests-v02", "node_modules"), path.join(dir, "tests-v02", "node_modules"), "dir");
  if (compilerLock) fs.symlinkSync(path.join(REPO, "tests-redteam5b", "node_modules"), path.join(dir, "tests-redteam5b", "node_modules"), "dir");
  return dir;
}

function run(dir, cmd, cmdArgs, env = {}) {
  const r = spawnSync(cmd, cmdArgs, { cwd: path.join(dir, "tests-v02"), encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GFLO_SOLC: "", ...env } });
  return { code: r.status, out: `${r.stdout || ""}${r.stderr || ""}` };
}
const compile = (dir, solc) => {
  const r = run(dir, "npm", ["run", "compile"], solc ? { GFLO_SOLC: solc } : {});
  if (r.code !== 0) throw new Error(`setup compile (${solc || "default"}) failed:\n${r.out.slice(-1500)}`);
};
const count = (out, word) => Number((new RegExp(`(\\d+) ${word}`).exec(out) || [])[1] || 0);

// Each trap: the mutation, the expectation, and a check of the observed result against it.
const TRAPS = [
  { id: "TR-01", copy: "A", mutation: "only the solc 0.8.34 Hardhat build exists (as in the deploy-archive job); DeployArchive runs without GFLO_SOLC",
    expected: "fails: HH700, the fixture's artifacts are looked up in the default .artifacts",
    run: (d) => run(d, "npx", ["hardhat", "test", "--no-compile", "test/DeployArchive.cjs"]),
    check: (r) => r.code !== 0 && /HH700/.test(r.out) },
  { id: "TR-02", copy: "A", mutation: "the same clean copy, DeployArchive with GFLO_SOLC=0.8.34",
    expected: "passes: 4 passing, 0 failing",
    run: (d) => run(d, "npx", ["hardhat", "test", "--no-compile", "test/DeployArchive.cjs"], { GFLO_SOLC: "0.8.34" }),
    check: (r) => r.code === 0 && count(r.out, "passing") === 4 && count(r.out, "failing") === 0 },
  { id: "TR-06", copy: "A", mutation: "one archived file changed (a trailing space in contracts/PathRuleRegistryV01.json)",
    expected: "build-archive --check fails naming the file; DeployArchive's SHA256SUMS test fails (1 failing)",
    run: (d) => {
      fs.appendFileSync(path.join(d, "deploy-archive", "v1-solc-0.8.34", "contracts", "PathRuleRegistryV01.json"), " ");
      const c = run(d, "node", ["archive/build-archive.cjs", "--check"]);
      const t = run(d, "npx", ["hardhat", "test", "--no-compile", "test/DeployArchive.cjs"], { GFLO_SOLC: "0.8.34" });
      return { code: c.code, out: c.out, test: t };
    },
    check: (r) => r.code !== 0 && /differs: contracts\/PathRuleRegistryV01\.json/.test(r.out)
      && r.test.code !== 0 && count(r.test.out, "failing") === 1 && /PathRuleRegistryV01\.json/.test(r.test.out) },
  { id: "TR-03", copy: "B", mutation: "GFLO_SOLC=0.8.99 (an unsupported compiler)",
    expected: "fails at config load: Unsupported GFLO_SOLC",
    run: (d) => run(d, "npx", ["hardhat", "compile"], { GFLO_SOLC: "0.8.99" }),
    check: (r) => r.code !== 0 && /Unsupported GFLO_SOLC: 0\.8\.99/.test(r.out) },
  { id: "TR-05", copy: "B", mutation: "no .artifacts-0.8.34 (the tested build was never compiled)",
    expected: "build-archive --check fails: missing .artifacts-0.8.34",
    run: (d) => run(d, "node", ["archive/build-archive.cjs", "--check"]),
    check: (r) => r.code !== 0 && /missing \.artifacts-0\.8\.34/.test(r.out) },
  { id: "TR-04", copy: "C", mutation: "the deployment compiler lock is not installed (no tests-redteam5b/node_modules)",
    expected: "build-archive and the 0.8.34 Hardhat compile both fail loudly: Cannot find module 'solc'",
    run: (d) => {
      const a = run(d, "node", ["archive/build-archive.cjs", "--check"]);
      const h = run(d, "npm", ["run", "compile"], { GFLO_SOLC: "0.8.34" });
      return { code: a.code, out: a.out, compile: h };
    },
    check: (r) => r.code !== 0 && /Cannot find module 'solc'/.test(r.out) && r.compile.code !== 0 && /Cannot find module 'solc'/.test(r.compile.out) },
  { id: "TR-07", copy: "D", mutation: "a deployment contract changes (a comment in contracts/PathRuleRegistryV01.sol) and the archive is not regenerated",
    expected: "build-archive --check fails: differs: contracts/PathRuleRegistryV01.json",
    run: (d) => run(d, "node", ["archive/build-archive.cjs", "--check"]),
    check: (r) => r.code !== 0 && /differs: contracts\/PathRuleRegistryV01\.json/.test(r.out) },
  { id: "TR-08", copy: "E", mutation: "every tests-v02 test file alone, then all of them in reverse order",
    expected: "every file passes alone; the reversed run passes with the same total",
    run: (d) => {
      const files = fs.readdirSync(path.join(d, "tests-v02", "test")).filter((f) => f.endsWith(".cjs")).sort();
      const alone = files.map((f) => ({ f, ...run(d, "npx", ["hardhat", "test", "--no-compile", `test/${f}`]) }));
      const reversed = run(d, "npx", ["hardhat", "test", "--no-compile", ...files.slice().reverse().map((f) => `test/${f}`)]);
      const total = alone.reduce((n, a) => n + count(a.out, "passing"), 0);
      return { code: reversed.code, out: reversed.out, alone: alone.map((a) => ({ file: a.f, code: a.code, passing: count(a.out, "passing"), failing: count(a.out, "failing") })), total };
    },
    check: (r) => r.alone.every((a) => a.code === 0 && a.failing === 0 && a.passing > 0)
      && r.code === 0 && count(r.out, "failing") === 0 && count(r.out, "passing") === r.total },
];

const SETUP = {
  A: () => { const d = cleanCopy(); compile(d, "0.8.34"); return d; },
  B: () => cleanCopy(),
  C: () => cleanCopy({ compilerLock: false }),
  D: () => {
    const d = cleanCopy();
    fs.appendFileSync(path.join(d, "contracts", "PathRuleRegistryV01.sol"), "\n// DT-01 TR-07 drift probe\n");
    compile(d, "0.8.34");
    return d;
  },
  E: () => { const d = cleanCopy(); compile(d, ""); return d; },
};

const report = { format: "gflo-dependency-traps/v1", repo: path.basename(REPO), traps: [] };
let ok = true;
const dirs = {};
try {
  for (const t of TRAPS) {
    if (only && !only.includes(t.id)) continue;
    if (!dirs[t.copy]) dirs[t.copy] = SETUP[t.copy]();
    const started = Date.now();
    const r = t.run(dirs[t.copy]);
    const good = t.check(r);
    if (!good) ok = false;
    const observed = { exit: r.code, tail: r.out.slice(-600) };
    if (r.test) observed.deployArchive = { exit: r.test.code, passing: count(r.test.out, "passing"), failing: count(r.test.out, "failing") };
    if (r.compile) observed.compile = { exit: r.compile.code, tail: r.compile.out.slice(-300) };
    if (r.alone) Object.assign(observed, { alone: r.alone, reversedPassing: count(r.out, "passing"), total: r.total });
    report.traps.push({ id: t.id, mutation: t.mutation, expected: t.expected, observed,
      verdict: good ? "AS EXPECTED" : "NOT AS EXPECTED", seconds: Math.round((Date.now() - started) / 1000) });
    console.log(`${t.id} ${good ? "AS EXPECTED" : "NOT AS EXPECTED"}: ${t.mutation}\n       expected: ${t.expected}`);
    if (!good) console.log("       observed (tail):\n" + r.out.slice(-1200).replace(/^/gm, "         "));
  }
} catch (err) {
  ok = false;
  report.error = err.message;
  console.error("harness error: " + err.message);
} finally {
  if (!keep) for (const d of copies) fs.rmSync(d, { recursive: true, force: true });
}
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + "\n");
console.log(`report: ${path.relative(process.cwd(), outFile)}`);
console.log(ok ? "DT-01 dependency traps: every trap behaved as expected." : "DT-01 dependency traps: FAILED");
process.exit(ok ? 0 : 1);
