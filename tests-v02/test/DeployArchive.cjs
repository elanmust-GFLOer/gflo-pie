const { expect } = require("chai");
const { ethers } = require("hardhat");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// Deployment archive (docs/security/deployment-compiler-pin/README.md): the 10 contracts are
// deployed from the ARCHIVED solc 0.8.34 bytecode (not from this Hardhat build), and
// archive/verify-runtime.cjs must accept the code on chain, report the immutable values and the
// codehash, and reject tampered or foreign code. The dependencies (EAS, ERC-8004 Identity and
// Reputation) come from the agent-stack fixture.

const agentStack = require("../fixtures/agent-stack.cjs");
const { verifyRuntime, loadArchived, ARCHIVE } = require("../archive/verify-runtime.cjs");
const { CONTRACTS } = require("../archive/build-archive.cjs");

const pad = (addr) => "0x" + addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");

async function deployArchived(name, signer, ...args) {
  const a = loadArchived(name);
  const c = await new ethers.ContractFactory(a.abi, a.bytecode, signer).deploy(...args);
  await c.waitForDeployment();
  return c;
}

async function deployAll() {
  const s = await agentStack.setup();
  const gov = s.gov;
  const at = async (c) => c.getAddress();
  const d = {};
  d.PIECoreIgnitionV01 = await deployArchived("PIECoreIgnitionV01", gov, gov.address);
  d.PathRuleRegistryV01 = await deployArchived("PathRuleRegistryV01", gov, gov.address);
  d.TrustedXPSourceRegistryV02 = await deployArchived("TrustedXPSourceRegistryV02", gov, await at(d.PIECoreIgnitionV01), gov.address);
  d.EffectiveTierGateV01 = await deployArchived("EffectiveTierGateV01", gov, await at(d.PIECoreIgnitionV01), await at(d.TrustedXPSourceRegistryV02));
  d.TierProgressionV01 = await deployArchived("TierProgressionV01", gov, await at(d.PIECoreIgnitionV01), await at(d.TrustedXPSourceRegistryV02));
  d.XPAttestationResolverV02 = await deployArchived("XPAttestationResolverV02", gov, await at(s.eas), await at(d.PIECoreIgnitionV01), await at(d.PathRuleRegistryV01), gov.address);
  d.AgentBindingRegistryV01 = await deployArchived("AgentBindingRegistryV01", gov, await at(s.identity), await at(d.PIECoreIgnitionV01), await at(d.EffectiveTierGateV01), gov.address);
  d.AgentXPResolverV01 = await deployArchived("AgentXPResolverV01", gov, await at(s.eas), await at(d.AgentBindingRegistryV01), gov.address);
  d.AgentTierGateV01 = await deployArchived("AgentTierGateV01", gov, await at(d.AgentBindingRegistryV01), await at(d.AgentXPResolverV01), await at(d.EffectiveTierGateV01));
  d.GFLOReputationPublisherV01 = await deployArchived("GFLOReputationPublisherV01", gov, await at(s.reputation), await at(d.AgentXPResolverV01), gov.address);
  return { s, d };
}

describe("Deployment archive — solc 0.8.34 build, deployed and verified (docs/security/deployment-compiler-pin)", function () {
  it("the archive is intact: every file matches SHA256SUMS, and it lists exactly the decided 10 contracts", async function () {
    const sums = fs.readFileSync(path.join(ARCHIVE, "SHA256SUMS"), "utf8").trim().split("\n").map((l) => l.split(/\s+/));
    for (const [sum, file] of sums) {
      expect(crypto.createHash("sha256").update(fs.readFileSync(path.join(ARCHIVE, file))).digest("hex"), file).to.equal(sum);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(ARCHIVE, "manifest.json"), "utf8"));
    expect(manifest.contracts.map((c) => c.name)).to.deep.equal(CONTRACTS);
    expect(manifest.compiler.longVersion).to.match(/^0\.8\.34\+commit\./);
    expect(manifest.settings).to.include({ evmVersion: "cancun" });
    expect(manifest.settings.optimizer).to.deep.equal({ enabled: true, runs: 200 });
    expect(manifest.settings.viaIR).to.equal(undefined);
  });

  it("all 10 contracts deploy from the archived bytecode and their code on chain verifies", async function () {
    const { d } = await deployAll();
    for (const name of CONTRACTS) {
      const code = await ethers.provider.getCode(await d[name].getAddress());
      const r = verifyRuntime(name, code);
      expect(r.ok, `${name}: ${r.reason}`).to.equal(true);
      expect(r.codehash).to.equal(ethers.keccak256(code));
      expect(r.immutables.length).to.equal(Object.keys(loadArchived(name).immutableReferences).length);
    }
  });

  it("the reported immutables are the constructor values (XPAttestationResolverV02: EAS, core, Path registry)", async function () {
    const { s, d } = await deployAll();
    const r = verifyRuntime("XPAttestationResolverV02", await ethers.provider.getCode(await d.XPAttestationResolverV02.getAddress()));
    const values = r.immutables.map((x) => x.value);
    for (const addr of [await s.eas.getAddress(), await d.PIECoreIgnitionV01.getAddress(), await d.PathRuleRegistryV01.getAddress()]) {
      expect(values).to.include(pad(addr));
    }
    expect(values).to.include(await d.XPAttestationResolverV02.schemaUID());
  });

  it("tampered code is rejected: a changed byte outside the immutables, another contract's code, an inconsistent immutable", async function () {
    const { d } = await deployAll();
    const code = await ethers.provider.getCode(await d.AgentXPResolverV01.getAddress());
    const bytes = Buffer.from(code.slice(2), "hex");
    const flipped = Buffer.from(bytes); flipped[0] ^= 0xff;
    expect(verifyRuntime("AgentXPResolverV01", "0x" + flipped.toString("hex"))).to.include({ ok: false, reason: "byte 0 differs from the archive outside the immutables" });
    const other = await ethers.provider.getCode(await d.XPAttestationResolverV02.getAddress());
    expect(verifyRuntime("AgentXPResolverV01", other).ok).to.equal(false);
    const [id, refs] = Object.entries(loadArchived("AgentXPResolverV01").immutableReferences).find(([, r]) => r.length > 1);
    const split = Buffer.from(bytes); split[refs[1].start + refs[1].length - 1] ^= 0x01;
    expect(verifyRuntime("AgentXPResolverV01", "0x" + split.toString("hex"))).to.include({ ok: false, reason: `immutable ${id} holds different values at its positions` });
  });
});
