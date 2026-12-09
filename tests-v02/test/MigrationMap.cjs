const { expect } = require("chai");
const { ethers } = require("hardhat");
const fs = require("node:fs");
const path = require("node:path");

// Migration map v0.2 (docs/security/migration-map-v0.2/README.md), #24 plan item 6, revised after
// INDEP-REVIEW-01 (gflo-pie #63). The map is run on the Hardhat network from the deployment archive's
// bytecode (migration/run-map.cjs): every step's postcondition (named getters included), every
// beforeEnable and final invariant must hold, and the deployed system must accept a current-epoch
// attestation and reject a stale one, for the human and the agent resolver, and publish and retract a
// verified agent task on ERC-8004. External dependencies (EAS 1.9.0, ERC-8004 Identity and Reputation)
// come from the agent-stack fixture; their codehash, implementation and owner pins are read from those
// fixture instances here (on a real chain they must come from independent evidence).
// Synthetic OWNER_INPUT values only. No real chain, address or key.
// GFLO_MIGRATION_MAP and GFLO_MIGRATION_ARCHIVE select another map or archive copy (the mutation gate).

const { deployArt, deployERC8004Identity, deployERC8004Reputation, addr, advance, coder, id, event, now } = require("../fixtures/agent-stack.cjs");
const { attesterEpochs } = require("../fixtures/eas-epochs.cjs");
const { loadMap, validateMap, executeMap } = require("../migration/run-map.cjs");
const { loadArchived } = require("../archive/verify-runtime.cjs");
const { CONTRACTS } = require("../archive/build-archive.cjs");
const EAS_ART = require("@ethereum-attestation-service/eas-contracts/artifacts/contracts/EAS.sol/EAS.json");
const REG_ART = require("@ethereum-attestation-service/eas-contracts/artifacts/contracts/SchemaRegistry.sol/SchemaRegistry.json");

const ARCHIVE_DIR = process.env.GFLO_MIGRATION_ARCHIVE ? path.resolve(process.env.GFLO_MIGRATION_ARCHIVE) : undefined;
const RECORD = path.join(__dirname, "..", "evidence", "migration", "record.json");
// The order DeployArchive.cjs deploys and verifies.
const DEPLOY_ORDER = ["PIECoreIgnitionV01", "PathRuleRegistryV01", "TrustedXPSourceRegistryV02", "EffectiveTierGateV01",
  "TierProgressionV01", "XPAttestationResolverV02", "AgentBindingRegistryV01", "AgentXPResolverV01", "AgentTierGateV01",
  "GFLOReputationPublisherV01"];

const ERC1967_IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const at = (name, address, signer) => new ethers.Contract(address, loadArchived(name).abi, signer);

async function dryRun() {
  const [gov, humanAttester, agentAttester, human, operator, agentWallet] = await ethers.getSigners();
  const schemaRegistry = await deployArt(REG_ART, gov);
  const eas = await deployArt(EAS_ART, gov, await addr(schemaRegistry));
  const { identity, asBoot } = await deployERC8004Identity(gov);
  const { reputation } = await deployERC8004Reputation(identity, asBoot);
  const implementationCodehash = async (proxy) => ethers.keccak256(await ethers.provider.getCode(
    ethers.getAddress(ethers.dataSlice(await ethers.provider.getStorage(await addr(proxy), ERC1967_IMPLEMENTATION_SLOT), 12))));
  const codehash = async (c) => ethers.keccak256(await ethers.provider.getCode(await addr(c)));
  const inputs = {
    govAddress: gov.address,
    easCodehash: await codehash(eas), schemaRegistryCodehash: await codehash(schemaRegistry),
    identityImplementationCodehash: await implementationCodehash(identity), identityOwner: await identity.owner(),
    reputationImplementationCodehash: await implementationCodehash(reputation), reputationOwner: await reputation.owner(),
    bridgeAttesterAddress: humanAttester.address,
    humanRuleId: id("migration.dry-run.human-review"), humanRulePath: 2, humanRuleAmount: 100, humanRuleMaxClaims: 10,
    humanAttester: humanAttester.address, humanAttesterLevel: 1,
    agentRuleId: id("migration.dry-run.agent-task"), agentRuleAmount: 100, agentRuleMaxClaims: 10,
    agentAttester: agentAttester.address, agentAttesterLevel: 1,
    bridgeRuleName: "migration.dry-run.human-review",
  };
  const external = { EAS: await addr(eas), SchemaRegistry: await addr(schemaRegistry), ERC8004Identity: await addr(identity), ERC8004Reputation: await addr(reputation) };
  const record = await executeMap(loadMap(), { ethers, gov, external, inputs, archiveDir: ARCHIVE_DIR });
  const step = (sid) => record.steps.find((s) => s.id === sid);
  return { record, step, inputs, eas, identity, reputation, gov, humanAttester, agentAttester, human, operator, agentWallet };
}

describe("Migration map v0.2: dry run from the deployment archive (docs/security/migration-map-v0.2)", function () {
  it("MAP-FORMAT: the committed map is valid, holds no address, deploys each archived contract once in the DeployArchive order, binds every role by name and enables last", async function () {
    const map = loadMap();
    const { deployed, inputs } = validateMap(map, ethers);
    expect([...deployed.values()]).to.deep.equal(DEPLOY_ORDER);
    expect([...DEPLOY_ORDER].sort()).to.deep.equal([...CONTRACTS].sort());
    expect(inputs).to.include.members(["govAddress", "easCodehash", "identityOwner", "humanRuleId", "agentRuleId", "bridgeRuleName", "bridgeAttesterAddress"]);
    // IR-01: every deployment names the getter of each address argument it keeps.
    for (const s of map.steps.filter((x) => x.action === "deploy")) expect(s.post.getters.length, s.id).to.be.greaterThan(0);
    // IR-03: the enable phase is last, and invariants are checked before and after it.
    const phases = map.steps.map((s) => s.phase || "setup");
    expect(phases.indexOf("enable")).to.equal(phases.length - 4);
    expect(new Set(map.invariants.map((i) => i.when))).to.deep.equal(new Set(["beforeEnable", "final"]));
    expect(JSON.stringify(map)).to.not.match(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/);
    expect(map.network.chainId).to.equal("OWNER_INPUT");
    expect(map.bridge.env.GFLO_XP_RESOLVER_LEGACY).to.equal("");
  });

  it("MAP-DRY-RUN: every step runs from the archived bytecode; every postcondition and invariant holds", async function () {
    const { record } = await dryRun();
    expect(record.steps.every(Boolean)).to.equal(true);
    expect(record.steps.filter((s) => s.contract).map((s) => s.contract)).to.deep.equal(DEPLOY_ORDER);
    expect(record.invariants.length).to.equal(loadMap().invariants.length);
    expect(Object.keys(record.schemas)).to.deep.equal(["step:M07", "step:M14"]);
    expect(record.bridge.GFLO_XP_RESOLVER).to.equal(record.steps.find((s) => s.id === "M07").address);
    fs.mkdirSync(path.dirname(RECORD), { recursive: true });
    fs.writeFileSync(RECORD, JSON.stringify(record, null, 2) + "\n");
  });

  it("MAP-E2E-HUMAN: the deployed system credits a current-epoch attestation and rejects a stale one", async function () {
    const { step, inputs, eas, humanAttester, human } = await dryRun();
    const core = at("PIECoreIgnitionV01", step("M01").address, human);
    const paths = at("PathRuleRegistryV01", step("M02").address, human);
    const registry = at("TrustedXPSourceRegistryV02", step("M03").address, human);
    const res = at("XPAttestationResolverV02", step("M07").address, human);
    await core.createIdentity(2);
    const before = await registry.totalXP(human.address); // the identity's own starting XP
    const [re, le] = await attesterEpochs(res, inputs.humanRuleId, humanAttester);
    const attest = (ev, levelEpoch) => eas.connect(humanAttester).attest({ schema: step("M08").uid, data: {
      recipient: human.address, expirationTime: 0, revocable: true, refUID: ethers.ZeroHash, value: 0,
      data: coder.encode(["bytes32", "bytes32", "bytes32", "uint256", "uint256"], [inputs.humanRuleId, id("ev" + ev), id("evd" + ev), re, levelEpoch]) } });
    await expect(attest("stale", le + 1n)).to.be.revertedWithCustomError(res, "StaleAttesterEpoch");
    const uid = event(await (await attest("current", le)).wait(), eas.interface, "Attested").args.uid;
    await advance(Number(await res.CHALLENGE_PERIOD()) + 1);
    await res.finalize(uid);
    const expected = await paths.effectiveAmount(inputs.humanRuleId, inputs.humanRuleAmount, 2);
    expect(expected > 0n).to.equal(true);
    expect(await registry.totalXP(human.address)).to.equal(before + expected);
    expect(await res.validEarnedXP(human.address)).to.equal(expected);
  });

  it("MAP-E2E-AGENT: a bound agent's current-epoch attestation is credited and published, a stale one rejected, a revoked one retracted", async function () {
    const { step, inputs, eas, identity, gov, agentAttester, operator, agentWallet } = await dryRun();
    const core = at("PIECoreIgnitionV01", step("M01").address, operator);
    const binding = at("AgentBindingRegistryV01", step("M13").address, operator);
    const res = at("XPAttestationResolverV02", step("M07").address, operator);
    const agentRes = at("AgentXPResolverV01", step("M14").address, operator);
    const publisher = at("GFLOReputationPublisherV01", step("M18").address, operator);
    await core.createIdentity(2);
    const rc = await (await identity.connect(operator)["register(string)"]("ipfs://migration-dry-run")).wait();
    const agentId = event(rc, identity.interface, "Registered").args.agentId;
    const { chainId } = await ethers.provider.getNetwork();
    const deadline = BigInt(await now()) + 120n;
    const sig = await agentWallet.signTypedData(
      { name: "ERC8004IdentityRegistry", version: "1", chainId, verifyingContract: await addr(identity) },
      { AgentWalletSet: [{ name: "agentId", type: "uint256" }, { name: "newWallet", type: "address" },
        { name: "owner", type: "address" }, { name: "deadline", type: "uint256" }] },
      { agentId, newWallet: agentWallet.address, owner: operator.address, deadline });
    await identity.connect(operator).setAgentWallet(agentId, agentWallet.address, deadline, sig);
    await binding.bind(agentId);
    const [re, le] = await attesterEpochs(agentRes, inputs.agentRuleId, agentAttester);
    const attest = (ev, levelEpoch) => eas.connect(agentAttester).attest({ schema: step("M16").uid, data: {
      recipient: agentWallet.address, expirationTime: 0, revocable: true, refUID: ethers.ZeroHash, value: 0,
      data: coder.encode(["bytes32", "bytes32", "bytes32", "uint256", "uint256", "uint256"], [inputs.agentRuleId, id("aev" + ev), id("aevd" + ev), agentId, re, levelEpoch]) } });
    await expect(attest("stale", le + 1n)).to.be.revertedWithCustomError(agentRes, "StaleAttesterEpoch");
    const uid = event(await (await attest("current", le)).wait(), eas.interface, "Attested").args.uid;
    await advance(Number(await agentRes.CHALLENGE_PERIOD()) + 1);
    await agentRes.finalize(uid);
    expect(await agentRes.totalAgentXP(agentId)).to.equal(BigInt(inputs.agentRuleAmount));
    // IR-04: the publisher mirrors the verified task to ERC-8004 and retracts it once the grant is revoked.
    await publisher.publish(uid);
    expect(await publisher.feedbackIndex(uid)).to.be.greaterThan(0n);
    await agentRes.connect(gov).governanceRevoke(uid, id("migration.dry-run.revoked"), false);
    await publisher.unpublish(uid);
    expect(await publisher.feedbackIndex(uid)).to.equal(0n);
    expect(await res.owner()).to.equal((await ethers.getSigners())[0].address);
  });
});
