"use strict";
// I11 guard (DESIGN-006): PIE must never depend on EngineeringAgent code.
// No file outside ea/, including other CI workflows and root-level files, may reference
// the ea/ directory. The reverse direction (ea/ reading PIE files) is allowed.
//
// The scan is deny-by-default: it covers the whole repository and skips only ea/ itself,
// the two EA workflows, version-control and dependency directories, and untracked build
// output. A new PIE directory or a root-level file is therefore checked without any change
// here. The tests below run the same scanner on a temporary tree first (negative control).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const CODE_EXT = new Set([
  ".js", ".cjs", ".mjs", ".jsx", ".ts", ".cts", ".mts", ".tsx",
  ".sol", ".json", ".yml", ".yaml", ".toml", ".sh",
]);
const CODE_NAMES = new Set(["Dockerfile", "Makefile"]);
// Directories skipped wherever they appear: version control, installed dependencies, and
// Hardhat build output (untracked; absent in CI).
const SKIP_DIRS = new Set([".git", "node_modules", "artifacts", "cache"]);
// Paths relative to the repository root, with forward slashes. Only these may reference ea/.
const ALLOWED = new Set([
  "ea",
  ".github/workflows/ea-forecast-calibration.yml",
  ".github/workflows/ea-isolation-guard.yml",
]);

// A reference is any path segment named exactly "ea" followed by "/": in a require or
// import, a CI path filter, a run command or a workspace path. "ea/" preceded by a
// file-name character ("idea/", "area/") is not a reference.
const REFERENCE = /(?:^|[^A-Za-z0-9_.-])ea\//m;

function referencesEa(text) {
  return REFERENCE.test(text);
}

function* walk(root, dir = root) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join("/");
    if (ALLOWED.has(rel)) continue;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(root, full);
    } else if (entry.isFile() && (CODE_EXT.has(path.extname(entry.name)) || CODE_NAMES.has(entry.name))) {
      yield rel;
    }
  }
}

function scan(root) {
  const scanned = [];
  const offenders = [];
  for (const rel of walk(root)) {
    scanned.push(rel);
    if (referencesEa(fs.readFileSync(path.join(root, rel), "utf8"))) offenders.push(rel);
  }
  return { scanned, offenders };
}

test("the detector itself catches references into ea/ (negative control)", () => {
  assert.ok(referencesEa('const s = require("../../ea/forecast-calibration/src/scorer.cjs");'));
  assert.ok(referencesEa("import { score } from '../ea/forecast-calibration/src/scorer.cjs';"));
  assert.ok(referencesEa("    paths:\n      - 'ea/**'"));
  assert.ok(referencesEa("      - run: node ea/forecast-calibration/src/scorer.cjs"), "a bare path in a run command");
  assert.ok(referencesEa("working-directory: ${{ github.workspace }}/ea/forecast-calibration"), "a workspace path");
  assert.ok(!referencesEa('const x = require("./area/team.cjs");'), "words ending in -ea are not references");
  assert.ok(!referencesEa("// the idea/plan text"), "prose is not a reference");
});

test("the scanner covers root-level files and any directory (negative control on a temporary tree)", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ea-i11-"));
  try {
    const put = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), text);
    };
    const ref = 'require("./ea/forecast-calibration/src/scorer.cjs");\n';
    // Must be caught: root-level files, a directory that did not exist before, other workflows.
    put("deploy.js", ref);
    put("package.json", '{ "workspaces": ["ea/*"] }\n');
    put("brand-new-dir/deep/x.cjs", ref);
    put("test/probe.js", ref);
    put(".github/workflows/other.yml", "on:\n  push:\n    paths: ['ea/**']\n");
    put("Dockerfile", "COPY ea/ /app/ea/\n");
    // Must be ignored: ea/ itself, the EA workflows, dependency and build directories, prose.
    put("ea/forecast-calibration/src/self.cjs", ref);
    put(".github/workflows/ea-isolation-guard.yml", "paths: ['ea/**']\n");
    put(".github/workflows/ea-forecast-calibration.yml", "paths: ['ea/**']\n");
    put("node_modules/pkg/index.js", ref);
    put("artifacts/build.json", '{ "source": "ea/x" }\n');
    put("docs/notes.md", "See ea/forecast-calibration/README.md.\n");
    put("clean.js", 'require("./area/team.cjs");\n');

    const { scanned, offenders } = scan(tmp);
    assert.deepEqual(offenders.sort(), [
      ".github/workflows/other.yml",
      "Dockerfile",
      "brand-new-dir/deep/x.cjs",
      "deploy.js",
      "package.json",
      "test/probe.js",
    ]);
    assert.ok(scanned.includes("clean.js"));
    assert.ok(!scanned.some((rel) => rel.startsWith("ea/") || rel.startsWith("node_modules/") || rel.startsWith("artifacts/")));
    assert.ok(!scanned.includes("docs/notes.md"), "prose files are not code");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("no file outside ea/ references ea/", () => {
  const { scanned, offenders } = scan(ROOT);
  assert.ok(scanned.length > 100, `the repository was scanned (${scanned.length} files)`);
  for (const expected of ["package.json", "hardhat.config.js", "contracts", ".github/workflows/"]) {
    assert.ok(scanned.some((rel) => rel === expected || rel.startsWith(expected.endsWith("/") ? expected : expected + "/")), `scan covers ${expected}`);
  }
  assert.deepEqual(offenders, [], `files outside ea/ must not reference ea/: ${offenders.join(", ")}`);
});
