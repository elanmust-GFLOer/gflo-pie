"use strict";
// Migration map runner (docs/security/migration-map-v0.1/README.md).
//
// validateMap() checks a gflo-migration-map/v0.1 document without any chain: every reference resolves
// to an earlier step, a declared external dependency or a named OWNER_INPUT; every archived contract
// is deployed exactly once; no literal address appears; the bridge settings parse like bridge/run.cjs.
// checkArchive() checks the deployment archive against the map's pin and its SHA256SUMS.
// executeMap() runs the map step by step from the archived bytecode and checks every postcondition and
// the final-state invariants. It is meant for the Hardhat network only (test/MigrationMap.cjs): it
// never reads an RPC URL or a key. The only environment input is GFLO_MIGRATION_MAP, a local map file
// for the mutation gate (mutation/migration-mutations.cjs).
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { ARCHIVE, loadArchived, verifyRuntime } = require("../archive/verify-runtime.cjs");
const { deployArchived } = require("../archive/deploy-archived.cjs");
const { CONTRACTS } = require("../archive/build-archive.cjs");
const REG_ART = require("@ethereum-attestation-service/eas-contracts/artifacts/contracts/SchemaRegistry.sol/SchemaRegistry.json");

const FORMAT = "gflo-migration-map/v0.1";
const MAP_FILE = path.resolve(__dirname, "..", "..", "docs", "security", "migration-map-v0.1", "migration-map.json");
const ID = /^M\d{2}[a-z]?$/;
const REF = /^(gov|ext:[A-Za-z0-9]+|step:M\d{2}[a-z]?|codehash:M\d{2}[a-z]?|block:M\d{2}[a-z]?|OWNER_INPUT:[A-Za-z0-9]+)$/;
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const lower = (v) => (typeof v === "string" ? v.toLowerCase() : v);
const pad = (a) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");

// The same rule as bridge/run.cjs for GFLO_XP_RESOLVER_LEGACY (comma-separated address:deployBlock).
function parseLegacy(ethers, value) {
  const out = [];
  for (const entry of String(value).split(",").map((x) => x.trim()).filter(Boolean)) {
    const [a, block, extra] = entry.split(":");
    if (extra !== undefined || !/^\d+$/.test(block || "")) throw new Error("GFLO_XP_RESOLVER_LEGACY entries must be address:deployBlock");
    if (!ethers.isAddress(a)) throw new Error("invalid address in GFLO_XP_RESOLVER_LEGACY");
    out.push({ address: ethers.getAddress(a), deployBlock: Number(block) });
  }
  return out;
}

function validateMap(map, ethers) {
  const fail = (m) => { throw new Error(m); };
  if (!map || map.format !== FORMAT) fail(`not a ${FORMAT} document`);
  const ext = map.external || {};
  if (!ext.gov || ext.gov.kind !== "account") fail("external.gov must be the governance account");
  // The legacy list is the one place an earlier instance's address belongs (bridge.legacyBasis); it
  // is checked by the bridge's own address:deployBlock rule below instead.
  const text = JSON.stringify({ ...map, bridge: { ...map.bridge, env: { ...(map.bridge || {}).env, GFLO_XP_RESOLVER_LEGACY: "" } } });
  const literal = text.match(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/);
  if (literal) fail(`literal address ${literal[0]} is not allowed in v0.1: use references`);
  const deployed = new Map(), seen = new Set(), inputs = new Set();
  const check = (where, ref, ok) => {
    if (typeof ref === "boolean" || typeof ref === "number") return;
    if (typeof ref !== "string" || !REF.test(ref)) fail(`${where}: unknown reference ${JSON.stringify(ref)}`);
    const [kind, name] = ref.includes(":") ? ref.split(":") : [ref, ""];
    if (kind === "ext" && (!ext[name] || name === "gov")) fail(`${where}: unresolved reference ${ref}`);
    if (["step", "codehash", "block"].includes(kind) && !ok(name)) fail(`${where}: unresolved reference ${ref}`);
    if (kind === "OWNER_INPUT") inputs.add(name);
  };
  const steps = Array.isArray(map.steps) ? map.steps : fail("steps must be a list");
  for (const s of steps) {
    if (!ID.test(s.id || "") || seen.has(s.id)) fail(`bad or duplicate step id ${s.id}`);
    const earlier = (n) => deployed.has(n);
    if (s.action === "deploy") {
      if (!CONTRACTS.includes(s.contract)) fail(`${s.id}: ${s.contract} is not in the deployment archive`);
      for (const a of s.args || []) check(s.id, a, earlier);
      for (const r of (s.post && s.post.immutables) || []) check(`${s.id} post`, r, (n) => n === s.id || earlier(n));
      deployed.set(s.id, s.contract);
    } else if (s.action === "call") {
      check(s.id, s.target, earlier);
      if (typeof s.fn !== "string" || !s.fn.startsWith("function ")) fail(`${s.id}: fn must be a human-readable ABI fragment`);
      if (s.from !== "gov") fail(`${s.id}: only gov sends calls in v0.1`);
      for (const a of s.args || []) check(s.id, a, earlier);
    } else if (s.action === "registerSchema") {
      check(s.id, s.resolver, earlier);
      if (typeof s.revocable !== "boolean") fail(`${s.id}: revocable must be a boolean`);
    } else fail(`${s.id}: unknown action ${s.action}`);
    seen.add(s.id);
  }
  for (const c of CONTRACTS) {
    const n = [...deployed.values()].filter((x) => x === c).length;
    if (n !== 1) fail(`archive contract ${c} is deployed ${n} times`);
  }
  const all = (n) => deployed.has(n);
  for (const inv of map.invariants || []) {
    if (inv.schemaRegistered) check(`invariant ${inv.id}`, inv.schemaRegistered, all);
    else { check(`invariant ${inv.id}`, inv.target, all); check(`invariant ${inv.id}`, inv.equals, all); }
  }
  const b = map.bridge || fail("bridge settings are missing");
  for (const [k, v] of Object.entries(b.env || {})) if (k !== "GFLO_XP_RESOLVER_LEGACY") check(`bridge ${k}`, v, all);
  if (typeof (b.env || {}).GFLO_XP_RESOLVER_LEGACY !== "string") fail("bridge GFLO_XP_RESOLVER_LEGACY must be a string");
  parseLegacy(ethers, b.env.GFLO_XP_RESOLVER_LEGACY);
  return { deployed, inputs: [...inputs].sort() };
}

function checkArchive(map, dir = ARCHIVE) {
  const sums = fs.readFileSync(path.join(dir, "SHA256SUMS"));
  if (sha256(sums) !== map.archive.sha256sums) {
    throw new Error(`archive pin: SHA256SUMS sha256 ${sha256(sums)} differs from the map's ${map.archive.sha256sums}`);
  }
  for (const line of sums.toString("utf8").trim().split("\n")) {
    const [sum, file] = line.split(/\s+/);
    if (sha256(fs.readFileSync(path.join(dir, file))) !== sum) throw new Error(`archive integrity: ${file} differs from SHA256SUMS`);
  }
}

function revertReason(err, abi, ethers) {
  const data = [err.data, err.error && err.error.data, err.info && err.info.error && err.info.error.data]
    .find((d) => typeof d === "string" && d.startsWith("0x"))
    || ((/return data: (0x[0-9a-fA-F]*)/.exec(err.message || "") || [])[1]);
  if (data && abi) {
    try { const e = new ethers.Interface(abi).parseError(data); if (e) return e.name; } catch { /* not decodable */ }
  }
  const named = /reverted with custom error '([^'(]+)/.exec(err.message || "") || /reverted with reason string '([^']*)'/.exec(err.message || "");
  return named ? named[1] : (err.shortMessage || err.message || String(err)).split("\n")[0];
}

async function executeMap(map, { ethers, gov, external, inputs = {}, archiveDir = ARCHIVE }) {
  const { deployed, inputs: needed } = validateMap(map, ethers);
  const missing = needed.filter((n) => inputs[n] === undefined);
  if (missing.length) throw new Error(`missing OWNER_INPUT: ${missing.join(", ")}`);
  checkArchive(map, archiveDir);

  const provider = ethers.provider;
  const rec = { steps: {}, schemas: {} };
  const resolve = (ref) => {
    if (typeof ref !== "string") return ref;
    if (ref === "gov") return gov.address;
    const [kind, name] = ref.split(":");
    if (kind === "ext") return external[name];
    if (kind === "step") return rec.steps[name].address;
    if (kind === "codehash") return rec.steps[name].codehash;
    if (kind === "block") return rec.steps[name].block;
    if (kind === "OWNER_INPUT") return inputs[name];
    throw new Error(`unresolvable ${ref}`);
  };
  const abiOf = (ref) => (ref.startsWith("step:") ? loadArchived(deployed.get(ref.slice(5)), archiveDir).abi : null);

  for (const [name, e] of Object.entries(map.external)) {
    if (e.kind !== "contract") continue;
    if (!external[name] || (await provider.getCode(external[name])) === "0x") throw new Error(`external ${name}: no code at the given address`);
    for (const c of e.checks || []) {
      const got = await new ethers.Contract(external[name], [c.fn], provider).getFunction(new ethers.Interface([c.fn]).fragments[0].name)();
      const want = c.equals.startsWith && c.equals.startsWith("ext:") ? external[c.equals.slice(4)] : c.equals;
      if (lower(String(got)) !== lower(String(want))) throw new Error(`external ${name}: ${c.fn} is ${got}, expected ${want}`);
    }
  }

  for (const s of map.steps) {
    if (s.action === "deploy") {
      const args = (s.args || []).map(resolve);
      const c = await deployArchived(ethers, s.contract, gov, args, archiveDir);
      const address = await c.getAddress();
      const rc = await c.deploymentTransaction().wait();
      const code = await provider.getCode(address);
      const r = verifyRuntime(s.contract, code, archiveDir);
      if (!r.ok) throw new Error(`${s.id}: verify-runtime: ${r.reason}`);
      rec.steps[s.id] = { id: s.id, contract: s.contract, address, txHash: rc.hash, block: rc.blockNumber, codehash: r.codehash, immutables: r.immutables.map((x) => x.value) };
      for (const ref of (s.post && s.post.immutables) || []) {
        const v = pad(resolve(ref));
        if (!rec.steps[s.id].immutables.includes(v)) throw new Error(`${s.id}: immutable ${ref} not found in the deployed code`);
      }
    } else if (s.action === "call") {
      const frag = new ethers.Interface([s.fn]).fragments[0];
      const target = resolve(s.target);
      let rc;
      try {
        rc = await (await new ethers.Contract(target, [s.fn], gov).getFunction(frag.format("sighash"))(...(s.args || []).map(resolve))).wait();
      } catch (err) {
        throw new Error(`${s.id}: ${frag.name} reverted: ${revertReason(err, abiOf(s.target), ethers)}`);
      }
      rec.steps[s.id] = { id: s.id, call: `${s.target}.${frag.name}`, txHash: rc.hash, block: rc.blockNumber };
    } else if (s.action === "registerSchema") {
      const resolverAddr = resolve(s.resolver);
      const res = new ethers.Contract(resolverAddr, ["function SCHEMA() view returns (string)", "function schemaUID() view returns (bytes32)"], provider);
      const [schema, uid] = [await res.SCHEMA(), await res.schemaUID()];
      const registry = new ethers.Contract(external.SchemaRegistry, REG_ART.abi, gov);
      const rc = await (await registry.register(schema, resolverAddr, s.revocable)).wait();
      const ev = rc.logs.map((l) => { try { return registry.interface.parseLog(l); } catch { return null; } }).find((l) => l && l.name === "Registered");
      if (!ev || ev.args.uid !== uid) throw new Error(`${s.id}: the registered UID differs from the resolver's schemaUID`);
      rec.steps[s.id] = { id: s.id, schemaFor: s.resolver, uid, schema, txHash: rc.hash, block: rc.blockNumber };
      rec.schemas[s.resolver] = uid;
    }
  }

  const invariants = [];
  const registry = new ethers.Contract(external.SchemaRegistry, REG_ART.abi, provider);
  for (const inv of map.invariants || []) {
    if (inv.schemaRegistered) {
      const uid = await new ethers.Contract(resolve(inv.schemaRegistered), ["function schemaUID() view returns (bytes32)"], provider).schemaUID();
      const recd = await registry.getSchema(uid);
      if (recd.uid !== uid) throw new Error(`invariant ${inv.id} failed: the schema of ${inv.schemaRegistered} is not registered`);
    } else {
      const frag = new ethers.Interface([inv.fn]).fragments[0];
      let got = await new ethers.Contract(resolve(inv.target), [inv.fn], provider).getFunction(frag.format("sighash"))();
      if (inv.index !== undefined) got = got[inv.index];
      const want = resolve(inv.equals);
      if (lower(String(got)) !== lower(String(want))) {
        throw new Error(`invariant ${inv.id} failed: ${inv.target}.${frag.name} is ${got}, expected ${inv.equals} (${want})`);
      }
    }
    invariants.push({ id: inv.id, ok: true });
  }

  const env = {};
  for (const [k, v] of Object.entries(map.bridge.env)) env[k] = k === "GFLO_XP_RESOLVER_LEGACY" ? v : String(resolve(v));
  parseLegacy(ethers, env.GFLO_XP_RESOLVER_LEGACY);
  if (map.bridge.ruleMustEqual && ethers.id(env.GFLO_RULE_NAME) !== resolve(map.bridge.ruleMustEqual)) {
    throw new Error(`bridge: GFLO_RULE_NAME does not hash to ${map.bridge.ruleMustEqual}`);
  }
  const { chainId } = await provider.getNetwork();
  return {
    format: "gflo-migration-record/v0.1",
    dryRun: true,
    chainId: Number(chainId),
    map: { file: "docs/security/migration-map-v0.1/migration-map.json", sha256: sha256(Buffer.from(JSON.stringify(map))) },
    archive: { path: map.archive.path, sha256sums: map.archive.sha256sums },
    external,
    steps: map.steps.map((s) => rec.steps[s.id]),
    schemas: rec.schemas,
    invariants,
    bridge: env,
  };
}

const loadMap = (file = process.env.GFLO_MIGRATION_MAP || MAP_FILE) => JSON.parse(fs.readFileSync(file, "utf8"));

module.exports = { FORMAT, MAP_FILE, loadMap, validateMap, checkArchive, executeMap, parseLegacy };
