#!/usr/bin/env node
"use strict";
// Deployment build archive (docs/security/deployment-compiler-pin/README.md).
//
//   node archive/build-archive.cjs          (re)write deploy-archive/v1-solc-0.8.34/
//   node archive/build-archive.cjs --check  rebuild in memory and compare byte for byte with the
//                                           committed archive; exit 1 on any difference
//
// Run from tests-v02 after `npm ci` in tests-v02 (import sources) and in tests-redteam5b (the
// locked solc 0.8.34). Both modes also check that every archived runtime code equals, apart from
// its CBOR metadata, the tests-v02 Hardhat build under the same compiler (.artifacts-0.8.34: run
// `GFLO_SOLC=0.8.34 npm run compile` first): that is the build the security suites and the
// mutation gates ran against.
//
// The build is a plain solc-js standard-JSON compilation, independent of Hardhat:
//   1. compile the target sources with an import callback (tests-v02/node_modules);
//   2. write a self-contained standard JSON with every source inline and compile it again without
//      a callback; both outputs must be identical for every target.
// The archive holds no absolute path, no timestamp and no host detail, so it is reproducible.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { keccak256 } = require("ethers");

const TESTS = path.resolve(__dirname, "..");
const ROOT = path.resolve(TESTS, "..");
const RT5B = path.join(ROOT, "tests-redteam5b");
const OUT = path.join(ROOT, "deploy-archive", "v1-solc-0.8.34");
const SOLC_VERSION = "0.8.34";

// The deployment set decided by the owner on 2026-12-06: the pilot chain (DESIGN-005) and the agent
// layer (DESIGN-003).
const CONTRACTS = [
  "PIECoreIgnitionV01", "PathRuleRegistryV01", "XPAttestationResolverV02", "TrustedXPSourceRegistryV02",
  "EffectiveTierGateV01", "TierProgressionV01",
  "AgentBindingRegistryV01", "AgentXPResolverV01", "AgentTierGateV01", "GFLOReputationPublisherV01",
];
// The tested settings (tests-v02/hardhat.config.cjs) for project contracts: no viaIR.
const SETTINGS = {
  optimizer: { enabled: true, runs: 200 },
  evmVersion: "cancun",
  outputSelection: { "*": { "*": [
    "abi", "storageLayout", "metadata", "evm.bytecode.object", "evm.deployedBytecode.object",
    "evm.deployedBytecode.immutableReferences", "evm.methodIdentifiers",
  ] } },
};

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const json = (value) => JSON.stringify(value, null, 2) + "\n";

function loadSolc() {
  const solc = require(require.resolve("solc", { paths: [RT5B] }));
  if (!solc.version().startsWith(SOLC_VERSION + "+")) throw new Error(`expected solc ${SOLC_VERSION}, got ${solc.version()}`);
  const lock = JSON.parse(fs.readFileSync(path.join(RT5B, "package-lock.json"), "utf8")).packages["node_modules/solc"];
  if (!lock || lock.version !== SOLC_VERSION) throw new Error("tests-redteam5b/package-lock.json does not lock solc " + SOLC_VERSION);
  return { solc, lock };
}

function findImports(name) {
  const file = name.startsWith("@") ? path.join(TESTS, "node_modules", name)
    : name.startsWith("contracts/") ? path.join(ROOT, name) : null;
  if (!file || !fs.existsSync(file)) return { error: `import not found: ${name}` };
  return { contents: fs.readFileSync(file, "utf8") };
}

function compile(solc, input, withCallback) {
  const out = JSON.parse(withCallback ? solc.compile(JSON.stringify(input), { import: findImports }) : solc.compile(JSON.stringify(input)));
  const errors = (out.errors || []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error("compile errors:\n" + errors.map((e) => e.formattedMessage).join("\n"));
  return out;
}

const targetOutput = (out, name) => {
  const c = out.contracts[`contracts/${name}.sol`]?.[name];
  if (!c) throw new Error(`no output for ${name}`);
  return c;
};

// The code-related view of a contract output, without AST ids.
function codeView(c) {
  const positions = Object.values(c.evm.deployedBytecode.immutableReferences).map((refs) => refs.map((r) => `${r.start}:${r.length}`).join(",")).sort();
  // solc also writes AST ids into type names (t_struct(Identity)3592_storage) and into struct
  // members (astId): drop every astId, strip the ids from names, and sort object keys.
  const norm = (v) => Array.isArray(v) ? v.map(norm)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "astId")
        .map(([k, x]) => [k.replace(/\)\d+/g, ")#"), norm(x)]).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
    : typeof v === "string" ? v.replace(/\)\d+/g, ")#") : v;
  return { abi: c.abi, metadata: c.metadata, methodIdentifiers: c.evm.methodIdentifiers, bytecode: c.evm.bytecode.object,
    runtime: c.evm.deployedBytecode.object, positions, storage: norm(c.storageLayout.storage || []), types: norm(c.storageLayout.types || {}) };
}

// Runtime code without its trailing CBOR metadata (the last two bytes give the CBOR length).
function stripMetadata(hex) {
  const b = Buffer.from(hex.replace(/^0x/, ""), "hex");
  if (b.length < 2) return b;
  const n = b.readUInt16BE(b.length - 2);
  return b.subarray(0, b.length - 2 - n);
}

function build() {
  const { solc, lock } = loadSolc();
  const targets = Object.fromEntries(CONTRACTS.map((n) => [`contracts/${n}.sol`, { content: fs.readFileSync(path.join(ROOT, "contracts", `${n}.sol`), "utf8") }]));
  const first = compile(solc, { language: "Solidity", sources: targets, settings: SETTINGS }, true);

  // The self-contained standard JSON: every source the targets use, inline, in sorted order.
  const used = Object.keys(first.sources).sort();
  const sources = {};
  for (const s of used) sources[s] = { content: targets[s] ? targets[s].content : findImports(s).contents };
  const input = { language: "Solidity", sources, settings: SETTINGS };
  const second = compile(solc, input, false);

  const files = {};
  const contracts = [];
  for (const name of CONTRACTS) {
    const a = targetOutput(first, name), b = targetOutput(second, name);
    // AST ids (immutableReferences keys, storageLayout astId) depend on the source set and order of
    // the input, so they legitimately differ between the two builds; everything code-related must not.
    const va = codeView(a), vb = codeView(b);
    const differing = Object.keys(va).filter((k) => JSON.stringify(va[k]) !== JSON.stringify(vb[k]));
    if (differing.length) throw new Error(`${name}: the callback build and the self-contained build differ in ${differing.join(", ")}`);
    const runtime = "0x" + b.evm.deployedBytecode.object;
    const record = {
      contractName: name, sourceName: `contracts/${name}.sol`, compiler: solc.version(),
      abi: b.abi, storageLayout: b.storageLayout,
      bytecode: "0x" + b.evm.bytecode.object, deployedBytecode: runtime,
      immutableReferences: b.evm.deployedBytecode.immutableReferences,
      methodIdentifiers: b.evm.methodIdentifiers, metadata: b.metadata,
    };
    files[`contracts/${name}.json`] = json(record);
    contracts.push({
      name, sourceName: record.sourceName,
      creationSha256: sha256(Buffer.from(b.evm.bytecode.object, "hex")),
      runtimeSha256: sha256(Buffer.from(b.evm.deployedBytecode.object, "hex")),
      runtimeKeccak256BeforeImmutables: keccak256(runtime),
      runtimeBytes: b.evm.deployedBytecode.object.length / 2,
      immutableReferences: record.immutableReferences,
    });
  }
  files["standard-input.json"] = json(input);
  files["manifest.json"] = json({
    format: "gflo-deploy-archive/v1",
    decision: "docs/security/deployment-compiler-pin/README.md",
    compiler: { longVersion: solc.version(), npm: { package: "solc", version: lock.version, integrity: lock.integrity, lockfile: "tests-redteam5b/package-lock.json" } },
    settings: SETTINGS,
    sources: used.map((s) => ({ sourceName: s, sha256: sha256(sources[s].content) })),
    contracts,
    tool: { path: "tests-v02/archive/build-archive.cjs", sha256: sha256(fs.readFileSync(__filename)) },
  });
  const names = Object.keys(files).sort();
  files["SHA256SUMS"] = names.map((f) => `${sha256(files[f])}  ${f}`).join("\n") + "\n";
  return files;
}

// Every archived runtime code must equal the Hardhat 0.8.34 build (the tested one) apart from metadata.
function checkAgainstHardhat(files) {
  const dir = path.join(TESTS, ".artifacts-0.8.34", ".sources", "contracts");
  if (!fs.existsSync(dir)) throw new Error("missing .artifacts-0.8.34: run `GFLO_SOLC=0.8.34 npm run compile` first");
  for (const name of CONTRACTS) {
    const hh = JSON.parse(fs.readFileSync(path.join(dir, `${name}.sol`, `${name}.json`), "utf8"));
    const ar = JSON.parse(files[`contracts/${name}.json`]);
    if (!stripMetadata(hh.deployedBytecode).equals(stripMetadata(ar.deployedBytecode))) {
      throw new Error(`${name}: archived runtime code differs from the tested Hardhat 0.8.34 build (metadata aside)`);
    }
  }
}

function main() {
  const check = process.argv.includes("--check");
  const files = build();
  checkAgainstHardhat(files);
  if (!check) {
    fs.rmSync(OUT, { recursive: true, force: true });
    for (const [f, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true });
      fs.writeFileSync(path.join(OUT, f), content);
    }
    console.log(`wrote ${Object.keys(files).length} files to ${path.relative(ROOT, OUT)} (solc ${SOLC_VERSION}, ${CONTRACTS.length} contracts)`);
    return;
  }
  const problems = [];
  const onDisk = [];
  const walk = (d, rel = "") => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(path.join(d, e.name), r); else onDisk.push(r);
  } };
  walk(OUT);
  for (const f of Object.keys(files)) {
    if (!onDisk.includes(f)) problems.push(`missing: ${f}`);
    else if (fs.readFileSync(path.join(OUT, f), "utf8") !== files[f]) problems.push(`differs: ${f}`);
  }
  for (const f of onDisk) if (!(f in files)) problems.push(`unexpected: ${f}`);
  if (problems.length) {
    console.error("deploy archive check FAILED (regenerate with `node archive/build-archive.cjs`):\n  " + problems.join("\n  "));
    process.exit(1);
  }
  console.log(`deploy archive check passed: ${Object.keys(files).length} files, ${CONTRACTS.length} contracts, solc ${SOLC_VERSION}; runtime code equals the Hardhat 0.8.34 build (metadata aside)`);
}

if (require.main === module) {
  try { main(); } catch (err) { console.error(err.message); process.exit(1); }
}
module.exports = { CONTRACTS, SOLC_VERSION, stripMetadata, OUT };
