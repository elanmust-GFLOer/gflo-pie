"use strict";
// Migration map runner (docs/security/migration-map-v0.2/README.md).
//
// validateMap() checks a gflo-migration-map/v0.2 document without any chain:
//   - every reference resolves to an earlier step, a declared external dependency or a named OWNER_INPUT;
//   - every archived contract is deployed exactly once;
//   - no literal address appears outside the bridge's legacy list;
//   - every "enable" step comes after every "setup" step;
//   - the bridge settings parse like bridge/run.cjs.
// checkArchive() checks the deployment archive against the map's pin and its SHA256SUMS.
// executeMap() runs the map from the archived bytecode. It checks:
//   - the governance signer against its pinned address;
//   - the external instances (code, codehash, ERC-1967 implementation and owner, getters);
//   - each deployment's runtime, immutables and named getters (constructor roles, INDEP-REVIEW-01 IR-01);
//   - each schema record field by field;
//   - the "beforeEnable" invariants before the enable phase and the "final" invariants after it.
// It is meant for the Hardhat network only (test/MigrationMap.cjs): it never reads an RPC URL or a key.
// The only environment input is GFLO_MIGRATION_MAP, a local map file for the mutation gate.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { ARCHIVE, loadArchived, verifyRuntime } = require("../archive/verify-runtime.cjs");
const { deployArchived } = require("../archive/deploy-archived.cjs");
const { CONTRACTS } = require("../archive/build-archive.cjs");
const REG_ART = require("@ethereum-attestation-service/eas-contracts/artifacts/contracts/SchemaRegistry.sol/SchemaRegistry.json");

const FORMAT = "gflo-migration-map/v0.2";
const MAP_FILE = path.resolve(__dirname, "..", "..", "docs", "security", "migration-map-v0.2", "migration-map.json");
const ERC1967_IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const ID = /^M\d{2}[a-z]?$/;
const REF = /^(gov|ext:[A-Za-z0-9]+|step:M\d{2}[a-z]?|codehash:M\d{2}[a-z]?|block:M\d{2}[a-z]?|OWNER_INPUT:[A-Za-z0-9]+)$/;
const WHEN = new Set(["beforeEnable", "final"]);
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const lower = (v) => (typeof v === "string" ? v.toLowerCase() : v);
const same = (a, b) => lower(String(a)) === lower(String(b));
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
  if (literal) fail(`literal address ${literal[0]} is not allowed in the map: use references`);
  const deployed = new Map(), seen = new Set(), inputs = new Set();
  const check = (where, ref, ok, literals = false) => {
    if (typeof ref === "boolean" || typeof ref === "number") return;
    if (typeof ref !== "string") fail(`${where}: unknown reference ${JSON.stringify(ref)}`);
    if (!REF.test(ref)) { if (literals) return; fail(`${where}: unknown reference ${JSON.stringify(ref)}`); }
    const [kind, name] = ref.includes(":") ? ref.split(":") : [ref, ""];
    if (kind === "ext" && (!ext[name] || name === "gov")) fail(`${where}: unresolved reference ${ref}`);
    if (["step", "codehash", "block"].includes(kind) && !ok(name)) fail(`${where}: unresolved reference ${ref}`);
    if (kind === "OWNER_INPUT") inputs.add(name);
  };
  const none = () => false;
  check("external gov", ext.gov.expected, none);
  if (!String(ext.gov.expected || "").startsWith("OWNER_INPUT:")) fail("external.gov.expected must be an OWNER_INPUT");
  for (const [name, e] of Object.entries(ext)) {
    if (e.kind !== "contract") continue;
    if (e.codehash !== undefined) check(`external ${name}`, e.codehash, none);
    if (e.proxy) { check(`external ${name}`, e.proxy.implementationCodehash, none); check(`external ${name}`, e.proxy.owner, none); }
    for (const c of e.checks || []) check(`external ${name}`, c.equals, none, true);
  }
  const steps = Array.isArray(map.steps) ? map.steps : fail("steps must be a list");
  let firstEnable = null;
  for (const s of steps) {
    if (!ID.test(s.id || "") || seen.has(s.id)) fail(`bad or duplicate step id ${s.id}`);
    const phase = s.phase || "setup";
    if (!["setup", "enable"].includes(phase)) fail(`${s.id}: unknown phase ${phase}`);
    if (phase === "enable") { firstEnable = firstEnable || s.id; if (s.action !== "call") fail(`${s.id}: an enable step must be a call`); }
    else if (firstEnable) fail(`enable step ${firstEnable} must come after every setup step`);
    const earlier = (n) => deployed.has(n);
    if (s.action === "deploy") {
      if (!CONTRACTS.includes(s.contract)) fail(`${s.id}: ${s.contract} is not in the deployment archive`);
      for (const a of s.args || []) check(s.id, a, earlier);
      for (const r of (s.post && s.post.immutables) || []) check(`${s.id} post`, r, (n) => n === s.id || earlier(n));
      for (const g of (s.post && s.post.getters) || []) {
        if (typeof g.fn !== "string" || !g.fn.startsWith("function ")) fail(`${s.id}: a getter must be a human-readable ABI fragment`);
        check(`${s.id} post`, g.equals, earlier);
      }
      deployed.set(s.id, s.contract);
    } else if (s.action === "call") {
      check(s.id, s.target, earlier);
      if (typeof s.fn !== "string" || !s.fn.startsWith("function ")) fail(`${s.id}: fn must be a human-readable ABI fragment`);
      if (s.from !== "gov") fail(`${s.id}: only gov sends calls`);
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
  const invIds = new Set();
  for (const inv of map.invariants || []) {
    if (invIds.has(inv.id)) fail(`duplicate invariant ${inv.id}`);
    invIds.add(inv.id);
    if (!WHEN.has(inv.when || "final")) fail(`invariant ${inv.id}: unknown when ${inv.when}`);
    if (inv.schemaRegistered) { check(`invariant ${inv.id}`, inv.schemaRegistered, all); continue; }
    check(`invariant ${inv.id}`, inv.target, all);
    check(`invariant ${inv.id}`, inv.equals, all);
    for (const a of inv.args || []) check(`invariant ${inv.id}`, a, all);
  }
  const b = map.bridge || fail("bridge settings are missing");
  for (const [k, v] of Object.entries(b.env || {})) if (k !== "GFLO_XP_RESOLVER_LEGACY") check(`bridge ${k}`, v, all);
  for (const k of ["ruleMustEqual", "attester", "attesterMustEqual"]) if (b[k] !== undefined) check(`bridge ${k}`, b[k], all);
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
  const value = (x) => (typeof x === "string" && REF.test(x) ? resolve(x) : x);
  const read = async (address, fn, args = []) => {
    const frag = new ethers.Interface([fn]).fragments[0];
    return { name: frag.name, got: await new ethers.Contract(address, [fn], provider).getFunction(frag.format("sighash"))(...args) };
  };
  const abiOf = (ref) => (ref.startsWith("step:") ? loadArchived(deployed.get(ref.slice(5)), archiveDir).abi : null);

  const wantGov = resolve(map.external.gov.expected);
  if (!same(gov.address, wantGov)) throw new Error(`gov signer ${gov.address} differs from ${map.external.gov.expected} (${wantGov})`);

  for (const [name, e] of Object.entries(map.external)) {
    if (e.kind !== "contract") continue;
    const code = external[name] ? await provider.getCode(external[name]) : "0x";
    if (code === "0x") throw new Error(`external ${name}: no code at the given address`);
    if (e.codehash !== undefined && !same(ethers.keccak256(code), resolve(e.codehash))) {
      throw new Error(`external ${name}: codehash ${ethers.keccak256(code)} differs from ${e.codehash}`);
    }
    if (e.proxy) {
      const impl = ethers.getAddress(ethers.dataSlice(await provider.getStorage(external[name], ERC1967_IMPLEMENTATION_SLOT), 12));
      const implHash = ethers.keccak256(await provider.getCode(impl));
      if (!same(implHash, resolve(e.proxy.implementationCodehash))) {
        throw new Error(`external ${name}: implementation codehash ${implHash} differs from ${e.proxy.implementationCodehash}`);
      }
      const { got: owner } = await read(external[name], "function owner() view returns (address)");
      if (!same(owner, resolve(e.proxy.owner))) throw new Error(`external ${name}: owner ${owner} differs from ${e.proxy.owner}`);
    }
    for (const c of e.checks || []) {
      const { got } = await read(external[name], c.fn);
      if (!same(got, value(c.equals))) throw new Error(`external ${name}: ${c.fn} is ${got}, expected ${c.equals}`);
    }
  }

  const schemaRegistry = new ethers.Contract(external.SchemaRegistry, REG_ART.abi, provider);
  const invariants = [];
  const checkInvariants = async (when) => {
    for (const inv of (map.invariants || []).filter((i) => (i.when || "final") === when)) {
      if (inv.schemaRegistered) {
        const { got: uid } = await read(resolve(inv.schemaRegistered), "function schemaUID() view returns (bytes32)");
        const recd = await schemaRegistry.getSchema(uid);
        if (recd.uid !== uid) throw new Error(`invariant ${inv.id} failed: the schema of ${inv.schemaRegistered} is not registered`);
      } else {
        let { name, got } = await read(resolve(inv.target), inv.fn, (inv.args || []).map(value));
        if (inv.index !== undefined) got = got[inv.index];
        const want = value(inv.equals);
        if (!same(got, want)) throw new Error(`invariant ${inv.id} failed: ${inv.target}.${name} is ${got}, expected ${inv.equals} (${want})`);
      }
      invariants.push({ id: inv.id, when, ok: true });
    }
  };

  let enabled = false;
  for (const s of map.steps) {
    if ((s.phase || "setup") === "enable" && !enabled) { await checkInvariants("beforeEnable"); enabled = true; }
    if (s.action === "deploy") {
      const args = (s.args || []).map(resolve);
      const c = await deployArchived(ethers, s.contract, gov, args, archiveDir);
      const address = await c.getAddress();
      const rc = await c.deploymentTransaction().wait();
      const code = await provider.getCode(address);
      const r = verifyRuntime(s.contract, code, archiveDir);
      if (!r.ok) throw new Error(`${s.id}: verify-runtime: ${r.reason}`);
      rec.steps[s.id] = { id: s.id, contract: s.contract, address, txHash: rc.hash, block: rc.blockNumber, codehash: r.codehash, immutables: r.immutables.map((x) => x.value), getters: {} };
      for (const ref of (s.post && s.post.immutables) || []) {
        if (!rec.steps[s.id].immutables.includes(pad(resolve(ref)))) throw new Error(`${s.id}: immutable ${ref} not found in the deployed code`);
      }
      // Constructor roles by name: a value in the immutable set is not enough (INDEP-REVIEW-01 IR-01).
      for (const g of (s.post && s.post.getters) || []) {
        const { name, got } = await read(address, g.fn);
        if (!same(got, resolve(g.equals))) throw new Error(`${s.id}: ${name}() is ${got}, expected ${g.equals}`);
        rec.steps[s.id].getters[name] = String(got);
      }
    } else if (s.action === "call") {
      const frag = new ethers.Interface([s.fn]).fragments[0];
      let rc;
      try {
        rc = await (await new ethers.Contract(resolve(s.target), [s.fn], gov).getFunction(frag.format("sighash"))(...(s.args || []).map(resolve))).wait();
      } catch (err) {
        throw new Error(`${s.id}: ${frag.name} reverted: ${revertReason(err, abiOf(s.target), ethers)}`);
      }
      rec.steps[s.id] = { id: s.id, phase: s.phase || "setup", call: `${s.target}.${frag.name}`, txHash: rc.hash, block: rc.blockNumber };
    } else if (s.action === "registerSchema") {
      const resolverAddr = resolve(s.resolver);
      const { got: schema } = await read(resolverAddr, "function SCHEMA() view returns (string)");
      const { got: uid } = await read(resolverAddr, "function schemaUID() view returns (bytes32)");
      const rc = await (await schemaRegistry.connect(gov).register(schema, resolverAddr, s.revocable)).wait();
      const ev = rc.logs.filter((l) => same(l.address, external.SchemaRegistry))
        .map((l) => { try { return schemaRegistry.interface.parseLog(l); } catch { return null; } }).find((l) => l && l.name === "Registered");
      if (!ev || ev.args.uid !== uid) throw new Error(`${s.id}: the registered UID differs from the resolver's schemaUID`);
      const recd = await schemaRegistry.getSchema(uid);
      for (const [field, want] of [["uid", uid], ["resolver", resolverAddr], ["revocable", s.revocable], ["schema", schema]]) {
        if (!same(recd[field], want)) throw new Error(`${s.id}: the schema record's ${field} is ${recd[field]}, expected ${want}`);
      }
      rec.steps[s.id] = { id: s.id, schemaFor: s.resolver, uid, schema, revocable: s.revocable, txHash: rc.hash, block: rc.blockNumber };
      rec.schemas[s.resolver] = uid;
    }
  }
  if (!enabled) await checkInvariants("beforeEnable");
  await checkInvariants("final");

  const env = {};
  for (const [k, v] of Object.entries(map.bridge.env)) env[k] = k === "GFLO_XP_RESOLVER_LEGACY" ? v : String(resolve(v));
  parseLegacy(ethers, env.GFLO_XP_RESOLVER_LEGACY);
  if (map.bridge.ruleMustEqual && ethers.id(env.GFLO_RULE_NAME) !== resolve(map.bridge.ruleMustEqual)) {
    throw new Error(`bridge: GFLO_RULE_NAME does not hash to ${map.bridge.ruleMustEqual}`);
  }
  if (map.bridge.attesterMustEqual && !same(resolve(map.bridge.attester), resolve(map.bridge.attesterMustEqual))) {
    throw new Error(`bridge: the attester ${resolve(map.bridge.attester)} differs from ${map.bridge.attesterMustEqual}`);
  }
  const { chainId } = await provider.getNetwork();
  return {
    format: "gflo-migration-record/v0.2",
    dryRun: true,
    chainId: Number(chainId),
    map: { file: path.relative(path.resolve(__dirname, "..", ".."), MAP_FILE), sha256: sha256(Buffer.from(JSON.stringify(map))) },
    archive: { path: map.archive.path, sha256sums: map.archive.sha256sums },
    gov: gov.address,
    external,
    steps: map.steps.map((s) => rec.steps[s.id]),
    schemas: rec.schemas,
    invariants,
    bridge: env,
  };
}

const loadMap = (file = process.env.GFLO_MIGRATION_MAP || MAP_FILE) => JSON.parse(fs.readFileSync(file, "utf8"));

module.exports = { FORMAT, MAP_FILE, loadMap, validateMap, checkArchive, executeMap, parseLegacy };
