// Shared fixture for the P0 SEC-03 regression tests (not a test file): XPAttestationResolverV01 or
// XPAttestationResolverV02 on the real EAS 1.9.0 contracts (prebuilt npm artifacts, as in
// test/XPAttestationResolverV01.eas.cjs). One PIE identity (alice), two standard rules (100 XP,
// level 1) and one high-trust rule (600 XP, level 2). attesterA is level 2 and allowed on RULE_A
// and HIGH; attesterB is level 1 and not allowed anywhere until a test allows it. For V02 every rule
// is assigned to a Path that alice did not select, so the effective amounts equal the base amounts.
const { ethers, network } = require("hardhat");

const EAS_ART = require("@ethereum-attestation-service/eas-contracts/artifacts/contracts/EAS.sol/EAS.json");
const REG_ART = require("@ethereum-attestation-service/eas-contracts/artifacts/contracts/SchemaRegistry.sol/SchemaRegistry.json");

const coder = ethers.AbiCoder.defaultAbiCoder();
const DAY = 24 * 60 * 60;
const CHALLENGE = 3 * DAY;
const PENDING = 1n, VALID = 2n, REVOKED = 3n;
const RULE_A = ethers.id("sec03.rule-A");
const RULE_B = ethers.id("sec03.rule-B");
const HIGH = ethers.id("sec03.rule-high");
const ALICE_PATH = 1, RULE_PATH = 2; // SOVEREIGN selected, rules on REFORMER: no Path bonus

const advance = async (seconds) => {
  await network.provider.send("evm_increaseTime", [seconds]);
  await network.provider.send("evm_mine");
};
const latest = async () => (await ethers.provider.getBlock("latest")).timestamp;

async function deployArt(art, signer, ...args) {
  const c = await new ethers.ContractFactory(art.abi, art.bytecode, signer).deploy(...args);
  await c.waitForDeployment();
  return c;
}
async function deploy(name, ...args) {
  const c = await (await ethers.getContractFactory(name)).deploy(...args);
  await c.waitForDeployment();
  return c;
}
const uidOf = (eas, receipt) => receipt.logs
  .map((l) => { try { return eas.interface.parseLog(l); } catch { return null; } })
  .find((e) => e && e.name === "Attested").args.uid;

async function setup(version) {
  const [owner, attesterA, attesterB, alice, relayer] = await ethers.getSigners();
  const schemaRegistry = await deployArt(REG_ART, owner);
  const eas = await deployArt(EAS_ART, owner, await schemaRegistry.getAddress());
  const core = await deploy("PIECoreIgnitionV01", owner.address);
  await core.connect(alice).createIdentity(ALICE_PATH);
  let paths = null, resolver;
  if (version === "V01") {
    resolver = await deploy("XPAttestationResolverV01", await eas.getAddress(), await core.getAddress(), owner.address);
  } else if (version === "V02") {
    paths = await deploy("PathRuleRegistryV01", owner.address);
    resolver = await deploy("XPAttestationResolverV02", await eas.getAddress(), await core.getAddress(), await paths.getAddress(), owner.address);
  } else {
    throw new Error(`unknown resolver version ${version}`);
  }
  await schemaRegistry.register(await resolver.SCHEMA(), await resolver.getAddress(), true);
  const schemaUID = await resolver.schemaUID();
  for (const [rule, amount] of [[RULE_A, 100], [RULE_B, 100], [HIGH, 600]]) {
    await resolver.registerRule(rule, amount, 10);
    if (paths) await paths.assignRule(rule, RULE_PATH);
  }
  await resolver.setAttesterLevel(attesterA.address, 2);
  await resolver.setAttesterLevel(attesterB.address, 1);
  await resolver.setRuleAttester(RULE_A, attesterA.address, true);
  await resolver.setRuleAttester(HIGH, attesterA.address, true);

  let n = 0;
  const payload = (rule) => {
    n += 1;
    return coder.encode(["bytes32", "bytes32", "bytes32"], [rule, ethers.id(`sec03.event.${n}`), ethers.id(`sec03.evidence.${n}`)]);
  };
  // A direct EAS attestation by `signer`; returns its UID.
  async function attest(signer, rule = RULE_A) {
    const tx = await eas.connect(signer).attest({ schema: schemaUID, data: {
      recipient: alice.address, expirationTime: 0, revocable: true, refUID: ethers.ZeroHash, data: payload(rule), value: 0 } });
    return uidOf(eas, await tx.wait());
  }
  // An EAS-delegated attestation signed now by `signer` (EAS nonce and a one-hour deadline), not yet
  // submitted. submitDelegated(d) sends it through the relayer and returns its UID.
  async function signDelegated(signer, rule = RULE_A) {
    const domain = await eas.eip712Domain();
    const deadline = BigInt((await latest()) + 3600);
    const data = payload(rule);
    const msg = { attester: signer.address, schema: schemaUID, recipient: alice.address, expirationTime: 0,
      revocable: true, refUID: ethers.ZeroHash, data, value: 0, nonce: await eas.getNonce(signer.address), deadline };
    const sig = ethers.Signature.from(await signer.signTypedData(
      { name: domain.name, version: domain.version, chainId: domain.chainId, verifyingContract: domain.verifyingContract },
      { Attest: [
        { name: "attester", type: "address" }, { name: "schema", type: "bytes32" }, { name: "recipient", type: "address" },
        { name: "expirationTime", type: "uint64" }, { name: "revocable", type: "bool" }, { name: "refUID", type: "bytes32" },
        { name: "data", type: "bytes" }, { name: "value", type: "uint256" }, { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint64" }] }, msg));
    return { schema: schemaUID,
      data: { recipient: alice.address, expirationTime: 0, revocable: true, refUID: ethers.ZeroHash, data, value: 0 },
      signature: { v: sig.v, r: sig.r, s: sig.s }, attester: signer.address, deadline };
  }
  async function submitDelegated(request) {
    return uidOf(eas, await (await eas.connect(relayer).attestByDelegation(request)).wait());
  }
  const status = async (uid) => (await resolver.grants(uid)).status;
  return { owner, attesterA, attesterB, alice, relayer, schemaRegistry, eas, core, paths, resolver, schemaUID,
    attest, signDelegated, submitDelegated, status };
}

module.exports = { DAY, CHALLENGE, PENDING, VALID, REVOKED, RULE_A, RULE_B, HIGH, advance, latest, setup };
