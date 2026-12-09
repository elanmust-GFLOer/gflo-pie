#!/usr/bin/env node
"use strict";
// Post-deployment check against the deployment archive (docs/security/deployment-compiler-pin/README.md).
//
//   node archive/verify-runtime.cjs <ContractName> <0xRuntimeHex | @file-with-hex>
//
// Every archived contract has immutables, so the code on chain is the archived runtime code with
// the immutable values written in at `immutableReferences`. The check:
//   - the length must equal the archived runtime code;
//   - every byte outside the immutable positions, the CBOR metadata included, must be identical;
//   - every position of one immutable must hold the same 32-byte value (the archive holds zeros);
// and it reports each immutable's value and the keccak256 codehash, which is what
// TrustedXPSourceRegistryV02 pins. Read-only: it never touches a chain.
const fs = require("node:fs");
const path = require("node:path");
const { keccak256 } = require("ethers");

const ARCHIVE = path.resolve(__dirname, "..", "..", "deploy-archive", "v1-solc-0.8.34");

// `dir` defaults to the committed archive; the migration-map mutation gate passes a tampered copy.
function loadArchived(name, dir = ARCHIVE) {
  const file = path.join(dir, "contracts", `${name}.json`);
  if (!/^[A-Za-z0-9]+$/.test(name) || !fs.existsSync(file)) throw new Error(`not in the deployment archive: ${name}`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function verifyRuntime(name, runtimeHex, dir = ARCHIVE) {
  const archived = loadArchived(name, dir);
  const expected = Buffer.from(archived.deployedBytecode.replace(/^0x/, ""), "hex");
  if (!/^0x[0-9a-fA-F]*$/.test(runtimeHex)) return { ok: false, reason: "runtime code is not 0x-prefixed hex" };
  const actual = Buffer.from(runtimeHex.slice(2), "hex");
  if (actual.length !== expected.length) {
    return { ok: false, reason: `length ${actual.length} differs from the archived ${expected.length} bytes` };
  }
  const masked = new Uint8Array(expected.length);
  const immutables = [];
  for (const [id, refs] of Object.entries(archived.immutableReferences)) {
    let value = null;
    for (const { start, length } of refs) {
      const slice = actual.subarray(start, start + length).toString("hex");
      if (value === null) value = slice;
      else if (slice !== value) return { ok: false, reason: `immutable ${id} holds different values at its positions` };
      if (!expected.subarray(start, start + length).equals(Buffer.alloc(length))) {
        return { ok: false, reason: `archived code is not zero at immutable ${id}: the archive itself is inconsistent` };
      }
      masked.fill(1, start, start + length);
    }
    immutables.push({ id, value: "0x" + value, positions: refs.length });
  }
  for (let i = 0; i < expected.length; i++) {
    if (!masked[i] && actual[i] !== expected[i]) return { ok: false, reason: `byte ${i} differs from the archive outside the immutables` };
  }
  return { ok: true, contract: name, compiler: archived.compiler, bytes: actual.length, codehash: keccak256(actual), immutables };
}

if (require.main === module) {
  const [name, arg] = process.argv.slice(2);
  if (!name || !arg) { console.error("usage: node archive/verify-runtime.cjs <ContractName> <0xRuntimeHex | @file>"); process.exit(2); }
  const hex = (arg.startsWith("@") ? fs.readFileSync(arg.slice(1), "utf8") : arg).trim();
  try {
    const r = verifyRuntime(name, hex);
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.ok ? 0 : 1);
  } catch (err) { console.error(err.message); process.exit(2); }
}
module.exports = { verifyRuntime, loadArchived, ARCHIVE };
