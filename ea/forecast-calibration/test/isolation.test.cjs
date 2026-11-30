"use strict";
// I11 guard (DESIGN-006): PIE must never depend on EngineeringAgent code.
// No file on the PIE side, including other CI workflows, may reference the ea/ directory.
// The reverse direction (ea/ reading PIE files) is allowed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const PIE_DIRS = ["contracts", "tests-v02", "tests-redteam5b", "bridge", "keeper", "scripts", "integration"];
const CODE_EXT = new Set([".js", ".cjs", ".mjs", ".ts", ".sol", ".json", ".yml", ".yaml", ".sh"]);
const SKIP = new Set(["node_modules", ".git", "artifacts", "cache", "evidence"]);
const OWN_WORKFLOW = "ea-forecast-calibration.yml";

// A reference is a module path or CI path that points into ea/.
const REFERENCE = /(?:require\s*\(|import\s*\(|from\s+|import\s+)['"][^'"]*(?:^|\/)ea\/|['"`]\.{0,2}\/?ea\/|(?:^|[\s'"])ea\/\*\*/m;

function referencesEa(text) {
  return REFERENCE.test(text);
}

function* walk(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  for (const entry of entries) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile() && CODE_EXT.has(path.extname(entry.name))) yield full;
  }
}

test("the detector itself catches references into ea/ (negative control)", () => {
  assert.ok(referencesEa('const s = require("../../ea/forecast-calibration/src/scorer.cjs");'));
  assert.ok(referencesEa("import { score } from '../ea/forecast-calibration/src/scorer.cjs';"));
  assert.ok(referencesEa("    paths:\n      - 'ea/**'"));
  assert.ok(!referencesEa('const x = require("./area/team.cjs");'), "words ending in -ea are not references");
  assert.ok(!referencesEa("// the idea/plan text"), "prose is not a reference");
});

test("no PIE-side file references ea/", () => {
  const offenders = [];
  let scanned = 0;
  for (const dir of PIE_DIRS) {
    for (const file of walk(path.join(ROOT, dir))) {
      scanned++;
      if (referencesEa(fs.readFileSync(file, "utf8"))) offenders.push(path.relative(ROOT, file));
    }
  }
  assert.ok(scanned > 0, "the PIE directories were found and scanned");
  assert.deepEqual(offenders, [], `PIE-side files must not reference ea/: ${offenders.join(", ")}`);
});

test("no other CI workflow references ea/", () => {
  const dir = path.join(ROOT, ".github", "workflows");
  const offenders = fs.readdirSync(dir)
    .filter((name) => name !== OWN_WORKFLOW && /\.ya?ml$/.test(name))
    .filter((name) => referencesEa(fs.readFileSync(path.join(dir, name), "utf8")));
  assert.deepEqual(offenders, []);
});
