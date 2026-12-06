const { expect } = require("chai");
const { ethers } = require("hardhat");

// P0 SEC-04: an attestation signed before the attester lost authorization (removed from the rule,
// or its level dropped below what the rule needs) must stay unusable after a re-add or a restore,
// including an unsubmitted EAS-delegated attestation. The schema data carries the attester's epochs
// (ruleEpoch, levelEpoch); onAttest rejects any other with StaleAttesterEpoch, and any data that is
// not exactly the schema's words with InvalidAttestation. D01-D09 run against
// XPAttestationResolverV01 and V02; G01-G04 against AgentXPResolverV01.
// See docs/security/p0-sec04-eas-delegation/README.md and tests-v02/mutation/sec04-mutations.cjs.

const { CHALLENGE, RULE_A, RULE_B, HIGH, advance, setup } = require("../sec-fixtures/eas-resolvers.cjs");
const agentStack = require("../fixtures/agent-stack.cjs");
const { attesterEpochs } = require("../fixtures/eas-epochs.cjs");

const coder = ethers.AbiCoder.defaultAbiCoder();
const W5 = ["bytes32", "bytes32", "bytes32", "uint256", "uint256"];

for (const V of ["V01", "V02"]) {
  describe(`P0 SEC-04 — XPAttestationResolver${V} schema epochs (D01-D09)`, function () {
    it(`D01-${V}: after remove and re-add, a delegated attestation signed for the new epoch is accepted and finalizes`, async function () {
      const { resolver, attesterA, alice, signDelegated, submitDelegated } = await setup(V);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await resolver.setRuleAttester(RULE_A, attesterA.address, true);
      const uid = await submitDelegated(await signDelegated(attesterA));
      expect(await resolver.grantAttesterGeneration(uid)).to.equal(1n);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uid)).to.emit(resolver, "GrantFinalized");
      expect(await resolver.validEarnedXP(alice.address)).to.equal(100n);
    });

    it(`D02-${V}: a correctly signed future ruleEpoch is StaleAttesterEpoch`, async function () {
      const { eas, relayer, resolver, attesterA, signDelegated } = await setup(V);
      const d = await signDelegated(attesterA, RULE_A, { ruleEpoch: 1n });
      await expect(eas.connect(relayer).attestByDelegation(d)).to.be.revertedWithCustomError(resolver, "StaleAttesterEpoch");
    });

    it(`D03-${V}: a correctly signed future levelEpoch is StaleAttesterEpoch`, async function () {
      const { eas, relayer, resolver, attesterA, signDelegated } = await setup(V);
      const d = await signDelegated(attesterA, RULE_A, { levelEpoch: 1n });
      await expect(eas.connect(relayer).attestByDelegation(d)).to.be.revertedWithCustomError(resolver, "StaleAttesterEpoch");
    });

    it(`D04-${V}: epochs are per rule: a remove and re-add on rule A leaves a rule B signature valid`, async function () {
      const { eas, relayer, resolver, attesterA, signDelegated, submitDelegated } = await setup(V);
      await resolver.setRuleAttester(RULE_B, attesterA.address, true);
      const a = await signDelegated(attesterA, RULE_A);
      const b = await signDelegated(attesterA, RULE_B);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await resolver.setRuleAttester(RULE_A, attesterA.address, true);
      await expect(eas.connect(relayer).attestByDelegation(a)).to.be.revertedWithCustomError(resolver, "StaleAttesterEpoch");
      // The rejected call reverted as a whole, so EAS's per-attester delegation nonce was not
      // consumed: B, signed under the same nonce, is still valid and is accepted.
      expect((await submitDelegated(b)).length).to.equal(66);
      expect(await resolver.attesterGeneration(RULE_A, attesterA.address)).to.equal(1n);
      expect(await resolver.attesterGeneration(RULE_B, attesterA.address)).to.equal(0n);
    });

    it(`D05-${V}: a level drop 2 -> 1 and back makes a high-trust signature stale, not a standard one`, async function () {
      const { resolver, attesterA, attest, attestTx } = await setup(V);
      const [hr, hl] = await attesterEpochs(resolver, HIGH, attesterA);
      const [sr, sl] = await attesterEpochs(resolver, RULE_A, attesterA);
      await resolver.setAttesterLevel(attesterA.address, 1);
      await resolver.setAttesterLevel(attesterA.address, 2);
      expect(await resolver.attesterLevelGeneration(attesterA.address, 2)).to.equal(1n);
      // Data prepared before the drop (the epochs it would have been signed under):
      await expect(attestTx(attesterA, HIGH, { ruleEpoch: hr, levelEpoch: hl })).to.be.revertedWithCustomError(resolver, "StaleAttesterEpoch");
      expect((await attest(attesterA, RULE_A, { ruleEpoch: sr, levelEpoch: sl })).length).to.equal(66);
    });

    it(`D06-${V}: the pre-SEC-04 data and schema are rejected: 3 words or 6 words are InvalidAttestation, the old schema WrongSchema`, async function () {
      const { schemaRegistry, resolver, attesterA, attestTx } = await setup(V);
      const old = coder.encode(["bytes32", "bytes32", "bytes32"], [RULE_A, ethers.id("d06.e"), ethers.id("d06.d")]);
      await expect(attestTx(attesterA, RULE_A, { data: old })).to.be.revertedWithCustomError(resolver, "InvalidAttestation");
      const [r, l] = await attesterEpochs(resolver, RULE_A, attesterA);
      const long = coder.encode([...W5, "uint256"], [RULE_A, ethers.id("d06.e"), ethers.id("d06.d"), r, l, 0n]);
      await expect(attestTx(attesterA, RULE_A, { data: long })).to.be.revertedWithCustomError(resolver, "InvalidAttestation");
      const oldSchema = "bytes32 ruleId,bytes32 eventId,bytes32 evidenceDigest";
      await schemaRegistry.register(oldSchema, await resolver.getAddress(), true);
      const oldUID = ethers.solidityPackedKeccak256(["string", "address", "bool"], [oldSchema, await resolver.getAddress(), true]);
      await expect(attestTx(attesterA, RULE_A, { schema: oldUID, data: old })).to.be.revertedWithCustomError(resolver, "WrongSchema");
    });

    it(`D07-${V}: a stale rejection consumes nothing; the same event and evidence with the current epochs are accepted`, async function () {
      const { resolver, attesterA, alice, attest, attestTx } = await setup(V);
      const ev = ethers.id("d07.event"), evd = ethers.id("d07.evidence");
      const stale = coder.encode(W5, [RULE_A, ev, evd, 0n, 0n]);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await resolver.setRuleAttester(RULE_A, attesterA.address, true);
      await expect(attestTx(attesterA, RULE_A, { data: stale })).to.be.revertedWithCustomError(resolver, "StaleAttesterEpoch");
      expect(await resolver.usedEvents(ev)).to.equal(false);
      expect(await resolver.claimsPerRule(alice.address, RULE_A)).to.equal(0n);
      const fresh = coder.encode(W5, [RULE_A, ev, evd, 1n, 0n]);
      expect((await attest(attesterA, RULE_A, { data: fresh })).length).to.equal(66);
      expect(await resolver.usedEvents(ev)).to.equal(true);
    });

    it(`D08-${V}: a removed attester is InvalidAttester whatever epochs its data carries`, async function () {
      const { resolver, attesterA, attestTx } = await setup(V);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      for (const ruleEpoch of [0n, 1n]) {
        await expect(attestTx(attesterA, RULE_A, { ruleEpoch, levelEpoch: 0n })).to.be.revertedWithCustomError(resolver, "InvalidAttester");
      }
    });

    it(`D09-${V}: the direct path is covered too: data prepared before a remove and re-add is StaleAttesterEpoch`, async function () {
      const { resolver, attesterA, attestTx } = await setup(V);
      const [r, l] = await attesterEpochs(resolver, RULE_A, attesterA);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await resolver.setRuleAttester(RULE_A, attesterA.address, true);
      await expect(attestTx(attesterA, RULE_A, { ruleEpoch: r, levelEpoch: l })).to.be.revertedWithCustomError(resolver, "StaleAttesterEpoch");
    });
  });
}

describe("P0 SEC-04 — AgentXPResolverV01 schema epochs (G01-G04)", function () {
  const AGENT_HIGH = ethers.id("sec04.agent.rule-high");
  async function agentSetup() {
    const s = await agentStack.setup();
    const agentId = await s.newBoundAgent(s.op, s.w1);
    return { ...s, agentId };
  }

  it("G01: data prepared before a remove and re-add is StaleAttesterEpoch; the current epochs are accepted", async function () {
    const { gov, agentRes, attCI, w1, agentId, attest, attestTx } = await agentSetup();
    const [r, l] = await attesterEpochs(agentRes, agentStack.RULE, attCI);
    await agentRes.connect(gov).setRuleAttester(agentStack.RULE, attCI.address, false);
    await agentRes.connect(gov).setRuleAttester(agentStack.RULE, attCI.address, true);
    await expect(attestTx(attCI, agentId, w1.address, { ruleEpoch: r, levelEpoch: l })).to.be.revertedWithCustomError(agentRes, "StaleAttesterEpoch");
    expect((await attest(attCI, agentId, w1.address)).length).to.equal(66);
  });

  it("G02: a future levelEpoch is StaleAttesterEpoch", async function () {
    const { agentRes, attCI, w1, agentId, attestTx } = await agentSetup();
    await expect(attestTx(attCI, agentId, w1.address, { levelEpoch: 1n })).to.be.revertedWithCustomError(agentRes, "StaleAttesterEpoch");
  });

  it("G03: the pre-SEC-04 4-word agent data is InvalidAttestation", async function () {
    const { eas, agentRes, attCI, w1, agentId, schemaUID } = await agentSetup();
    const data = coder.encode(["bytes32", "bytes32", "bytes32", "uint256"], [agentStack.RULE, ethers.id("g03.e"), ethers.id("g03.d"), agentId]);
    await expect(eas.connect(attCI).attest({ schema: schemaUID, data: {
      recipient: w1.address, expirationTime: 0, revocable: true, refUID: ethers.ZeroHash, data, value: 0 } }))
      .to.be.revertedWithCustomError(agentRes, "InvalidAttestation");
  });

  it("G04: a level drop 2 -> 1 and back makes a high-trust agent attestation prepared before it stale", async function () {
    const { gov, agentRes, attCI, w1, agentId, attestTx } = await agentSetup();
    await agentRes.connect(gov).registerRule(AGENT_HIGH, 600, 100);
    await agentRes.connect(gov).setAttesterLevel(attCI.address, 2);
    await agentRes.connect(gov).setRuleAttester(AGENT_HIGH, attCI.address, true);
    const [r, l] = await attesterEpochs(agentRes, AGENT_HIGH, attCI);
    await agentRes.connect(gov).setAttesterLevel(attCI.address, 1);
    await agentRes.connect(gov).setAttesterLevel(attCI.address, 2);
    await expect(attestTx(attCI, agentId, w1.address, { rule: AGENT_HIGH, ruleEpoch: r, levelEpoch: l }))
      .to.be.revertedWithCustomError(agentRes, "StaleAttesterEpoch");
  });
});
