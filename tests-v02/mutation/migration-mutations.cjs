#!/usr/bin/env node
"use strict";
// Migration map v0.2 mutation gate (docs/security/migration-map-v0.2/README.md).
// Run from tests-v02 after `npm ci` and a compile: node mutation/migration-mutations.cjs
// (GFLO_SOLC selects the toolchain and must match the compile.)
//
// The method of the SEC mutation gates, applied to the map and the archive instead of the contracts:
// each case writes a mutated copy of the committed map (or of the deployment archive) to a temporary
// folder, with every edit matching exactly once, and runs MAP-DRY-RUN from test/MigrationMap.cjs
// against it alone. A case counts as caught only when that test fails with the expected message; a
// harness error is an error, never a catch. The committed map and archive are never touched.
// The expectations below were written before the first run of this script (MM1-MM7 for v0.1 and
// carried to v0.2 with the new invariant ids; MM8-MM14 for v0.2, after INDEP-REVIEW-01, gflo-pie #63).
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const MAP = path.join(ROOT, "..", "docs", "security", "migration-map-v0.2", "migration-map.json");
const ARCHIVE = path.join(ROOT, "..", "deploy-archive", "v1-solc-0.8.34");
const TMP = fs.mkdtempSync(path.join(process.env.GFLO_MUTATION_TMPDIR || os.tmpdir(), "migration-mutations-"));

function only(list, pred, what) {
  const hits = list.map((x, i) => (pred(x) ? i : -1)).filter((i) => i >= 0);
  if (hits.length !== 1) throw new Error(`harness: ${what} matched ${hits.length} times, not exactly once`);
  return hits[0];
}
const step = (m, id) => only(m.steps, (s) => s.id === id, `step ${id}`);
const removeStep = (m, id) => { m.steps.splice(step(m, id), 1); };

function tamperRuntime(dir) {
  const f = path.join(dir, "contracts", "PIECoreIgnitionV01.json");
  const text = fs.readFileSync(f, "utf8");
  const key = '"deployedBytecode": "0x';
  if (text.split(key).length !== 2) throw new Error("harness: deployedBytecode matched other than once");
  const at = text.indexOf(key) + key.length + 10;
  fs.writeFileSync(f, text.slice(0, at) + (text[at] === "0" ? "1" : "0") + text.slice(at + 1));
}
function resum(dir) {
  const lines = fs.readFileSync(path.join(dir, "SHA256SUMS"), "utf8").trim().split("\n").map((l) => {
    const file = l.split(/\s+/)[1];
    return `${crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, file))).digest("hex")}  ${file}`;
  });
  fs.writeFileSync(path.join(dir, "SHA256SUMS"), lines.join("\n") + "\n");
}

const CASES = [
  { id: "BASELINE", what: "the committed map and archive", pass: true },
  { id: "MM1", what: "M07 (the human resolver) moved before M01 (the core it needs)",
    map: (m) => { const [s] = m.steps.splice(step(m, "M07"), 1); m.steps.unshift(s); },
    fail: /unresolved reference step:M01/ },
  { id: "MM2", what: "M08 (the human schema registration) removed",
    map: (m) => removeStep(m, "M08"),
    fail: /invariant I05 failed: the schema of step:M07 is not registered/ },
  { id: "MM3", what: "M09 proposes the registry's own codehash instead of the verified M07 codehash",
    map: (m) => { const a = m.steps[step(m, "M09")].args; a[only(a, (x) => x === "codehash:M07", "codehash:M07")] = "codehash:M03"; },
    fail: /M09: proposePolicy reverted: PolicyCodeHashMismatch/ },
  { id: "MM4", what: "a legacy resolver entry without its deployBlock",
    map: (m) => { m.bridge.env.GFLO_XP_RESOLVER_LEGACY = "0x000000000000000000000000000000000000dEaD"; },
    fail: /GFLO_XP_RESOLVER_LEGACY entries must be address:deployBlock/ },
  { id: "MM5", what: "M06 (bindIgnition of TierProgressionV01) removed",
    map: (m) => removeStep(m, "M06"),
    fail: /invariant I01 failed: step:M01\.ignition is 0x0{40}, expected step:M05/ },
  { id: "MM6", what: "one archived file changed (PIECoreIgnitionV01 runtime), SHA256SUMS kept",
    archive: (dir) => tamperRuntime(dir),
    fail: /archive integrity: contracts\/PIECoreIgnitionV01\.json differs from SHA256SUMS/ },
  { id: "MM7", what: "one archived file changed and SHA256SUMS recomputed to match",
    archive: (dir) => { tamperRuntime(dir); resum(dir); },
    fail: /archive pin: SHA256SUMS sha256 [0-9a-f]{64} differs from the map's 151c660d/ },
  { id: "MM8", what: "M13's core and tier-gate arguments swapped (same type, same immutable set: IR-01)",
    map: (m) => { const a = m.steps[step(m, "M13")].args; const i = only(a, (x) => x === "step:M01", "step:M01"), j = only(a, (x) => x === "step:M04", "step:M04"); [a[i], a[j]] = [a[j], a[i]]; },
    fail: /M13: pie\(\) is 0x[0-9a-fA-F]{40}, expected step:M01/ },
  { id: "MM9", what: "the pinned governance address is another account (IR-03)",
    map: (m) => { m.external.gov.expected = "OWNER_INPUT:humanAttester"; },
    fail: /gov signer 0x[0-9a-fA-F]{40} differs from OWNER_INPUT:humanAttester/ },
  { id: "MM10", what: "M20 (the Registry's enable step) moved before M13 (IR-03)",
    map: (m) => { const [s] = m.steps.splice(step(m, "M20"), 1); m.steps.splice(step(m, "M13"), 0, s); },
    fail: /enable step M20 must come after every setup step/ },
  { id: "MM11", what: "M23 (the publisher's enable step) removed (IR-04)",
    map: (m) => removeStep(m, "M23"),
    fail: /invariant I26 failed: step:M18\.paused is true, expected false/ },
  { id: "MM12", what: "M08 registers the human schema as non-revocable",
    map: (m) => { const s = m.steps[step(m, "M08")]; if (s.revocable !== true) throw new Error("harness: M08 is not revocable"); s.revocable = false; },
    fail: /M08: the registered UID differs from the resolver's schemaUID/ },
  { id: "MM13", what: "M07p (pausing the human resolver before its schema exists) removed (IR-03)",
    map: (m) => removeStep(m, "M07p"),
    fail: /invariant I20 failed: step:M07\.paused is false, expected true/ },
  { id: "MM14", what: "the EAS codehash pin names the SchemaRegistry's codehash (IR-02)",
    map: (m) => { if (m.external.EAS.codehash !== "OWNER_INPUT:easCodehash") throw new Error("harness: EAS codehash pin"); m.external.EAS.codehash = "OWNER_INPUT:schemaRegistryCodehash"; },
    fail: /external EAS: codehash 0x[0-9a-f]{64} differs from OWNER_INPUT:schemaRegistryCodehash/ },
];

let ok = true;
const results = [];
try {
  for (const c of CASES) {
    const map = JSON.parse(fs.readFileSync(MAP, "utf8"));
    if (c.map) c.map(map);
    const mapFile = path.join(TMP, `${c.id}.json`);
    fs.writeFileSync(mapFile, JSON.stringify(map, null, 2));
    const env = { ...process.env, GFLO_MIGRATION_MAP: mapFile };
    if (c.archive) {
      const dir = path.join(TMP, `${c.id}-archive`);
      fs.cpSync(ARCHIVE, dir, { recursive: true });
      c.archive(dir);
      env.GFLO_MIGRATION_ARCHIVE = dir;
    }
    const r = spawnSync("npx", ["hardhat", "test", "--no-compile", "test/MigrationMap.cjs", "--grep", "MAP-DRY-RUN"],
      { cwd: ROOT, env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    const out = `${r.stdout || ""}${r.stderr || ""}`;
    const passing = /\b1 passing\b/.test(out) && !/\bfailing\b/.test(out);
    const failingOnce = /\b0 passing\b/.test(out) && /\b1 failing\b/.test(out);
    const good = c.pass ? r.status === 0 && passing : r.status !== 0 && failingOnce && c.fail.test(out);
    if (!good) ok = false;
    results.push({ id: c.id, what: c.what, expected: c.pass ? "MAP-DRY-RUN passes" : `fails: ${c.fail}`, verdict: good ? "AS EXPECTED" : "NOT AS EXPECTED" });
    console.log(`${c.id} ${good ? "AS EXPECTED" : "NOT AS EXPECTED"}: ${c.what}`);
    if (!good) console.log(out.split("\n").filter((l) => /passing|failing|Error|error|invariant|archive|reverted|unresolved/.test(l)).slice(0, 12).join("\n"));
  }
} catch (err) {
  ok = false;
  console.error("harness error: " + err.message);
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`toolchain: solc ${process.env.GFLO_SOLC || "0.8.28"} (GFLO_SOLC)`);
console.log(ok ? `Migration map mutation gate: every case (${results.length}) behaved as expected.` : "Migration map mutation gate: FAILED");
process.exit(ok ? 0 : 1);
