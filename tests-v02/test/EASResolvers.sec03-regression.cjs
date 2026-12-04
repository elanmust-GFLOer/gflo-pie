const { expect } = require("chai");
const { ethers } = require("hardhat");

// P0 SEC-03: the SEC-01 pattern on the EAS resolvers. A PENDING grant must not finalize after its
// attester lost authorization for the rule (removed, or its trust level dropped below what the rule
// needs) at any time since the attestation was accepted; for agents, also not while the agent's
// binding is inactive or after it was re-bound. Scenarios R01-R14 run against XPAttestationResolverV01
// and XPAttestationResolverV02; A01-A05 against AgentXPResolverV01.
// See docs/security/p0-sec03-eas-resolvers/README.md and tests-v02/mutation/sec03-mutations.cjs.

const { CHALLENGE, PENDING, VALID, REVOKED, RULE_A, RULE_B, HIGH, advance, setup } = require("../sec-fixtures/eas-resolvers.cjs");
const agentStack = require("../fixtures/agent-stack.cjs");

for (const V of ["V01", "V02"]) {
  describe(`P0 SEC-03 — XPAttestationResolver${V} finalize re-checks the attester (R01-R14)`, function () {
    it(`R01-${V}: a pending grant whose attester was removed cannot finalize, and grants no XP`, async function () {
      const { resolver, attesterA, alice, attest, status } = await setup(V);
      const uid = await attest(attesterA);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uid)).to.be.revertedWithCustomError(resolver, "AttesterAuthorizationInvalidated");
      expect(await status(uid)).to.equal(PENDING);
      expect(await resolver.validEarnedXP(alice.address)).to.equal(0n);
    });

    it(`R02-${V}: removing and re-adding the attester still invalidates the earlier pending grant`, async function () {
      const { resolver, attesterA, alice, attest } = await setup(V);
      const uid = await attest(attesterA);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await resolver.setRuleAttester(RULE_A, attesterA.address, true);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uid)).to.be.revertedWithCustomError(resolver, "AttesterAuthorizationInvalidated");
      expect(await resolver.validEarnedXP(alice.address)).to.equal(0n);
      expect(await resolver.attesterGeneration(RULE_A, attesterA.address)).to.equal(1n);
      expect(await resolver.grantAttesterGeneration(uid)).to.equal(0n);
    });

    it(`R03-${V}: without any change a grant finalizes at its deadline, once`, async function () {
      const { resolver, attesterA, alice, attest, status } = await setup(V);
      const uid = await attest(attesterA);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uid)).to.emit(resolver, "GrantFinalized").withArgs(uid, alice.address, 100);
      expect(await status(uid)).to.equal(VALID);
      expect(await resolver.validEarnedXP(alice.address)).to.equal(100n);
      await expect(resolver.finalize(uid)).to.be.revertedWithCustomError(resolver, "BadGrantStatus");
    });

    it(`R04-${V}: removing the attester from rule A leaves its grant under rule B valid`, async function () {
      const { resolver, attesterA, alice, attest } = await setup(V);
      await resolver.setRuleAttester(RULE_B, attesterA.address, true);
      const uidA = await attest(attesterA, RULE_A);
      const uidB = await attest(attesterA, RULE_B);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uidA)).to.be.revertedWithCustomError(resolver, "AttesterAuthorizationInvalidated");
      await expect(resolver.finalize(uidB)).to.emit(resolver, "GrantFinalized");
      expect(await resolver.validEarnedXP(alice.address)).to.equal(100n);
      expect(await resolver.attesterGeneration(RULE_A, attesterA.address)).to.equal(1n);
      expect(await resolver.attesterGeneration(RULE_B, attesterA.address)).to.equal(0n);
    });

    it(`R05-${V}: removing attester A leaves attester B's grant under the same rule valid`, async function () {
      const { resolver, attesterA, attesterB, alice, attest } = await setup(V);
      await resolver.setRuleAttester(RULE_A, attesterB.address, true);
      const uidA = await attest(attesterA);
      const uidB = await attest(attesterB);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uidA)).to.be.revertedWithCustomError(resolver, "AttesterAuthorizationInvalidated");
      await expect(resolver.finalize(uidB)).to.emit(resolver, "GrantFinalized");
      expect(await resolver.validEarnedXP(alice.address)).to.equal(100n);
    });

    it(`R06-${V}: re-confirming the attester and its level changes no generation; the grant finalizes`, async function () {
      const { resolver, attesterA, attest } = await setup(V);
      const uid = await attest(attesterA);
      await resolver.setRuleAttester(RULE_A, attesterA.address, true);
      await resolver.setAttesterLevel(attesterA.address, 2);
      expect(await resolver.attesterGeneration(RULE_A, attesterA.address)).to.equal(0n);
      expect(await resolver.attesterLevelGeneration(attesterA.address, 1)).to.equal(0n);
      expect(await resolver.attesterLevelGeneration(attesterA.address, 2)).to.equal(0n);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uid)).to.emit(resolver, "GrantFinalized");
    });

    it(`R07-${V}: a level drop 2 -> 1 invalidates a pending high-trust grant, also after the level is restored`, async function () {
      const { resolver, attesterA, alice, attest } = await setup(V);
      const uid = await attest(attesterA, HIGH);
      await resolver.setAttesterLevel(attesterA.address, 1);
      await resolver.setAttesterLevel(attesterA.address, 2);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uid)).to.be.revertedWithCustomError(resolver, "AttesterAuthorizationInvalidated");
      expect(await resolver.validEarnedXP(alice.address)).to.equal(0n);
      expect(await resolver.attesterLevelGeneration(attesterA.address, 2)).to.equal(1n);
      expect(await resolver.grantLevelGeneration(uid)).to.equal(0n);
    });

    it(`R08-${V}: a level drop 2 -> 1 leaves a pending standard grant (needs level 1) valid`, async function () {
      const { resolver, attesterA, alice, attest } = await setup(V);
      const uid = await attest(attesterA, RULE_A);
      await resolver.setAttesterLevel(attesterA.address, 1);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uid)).to.emit(resolver, "GrantFinalized");
      expect(await resolver.validEarnedXP(alice.address)).to.equal(100n);
      expect(await resolver.attesterLevelGeneration(attesterA.address, 1)).to.equal(0n);
    });

    it(`R09-${V}: a level drop to 0 and back invalidates a pending standard grant`, async function () {
      const { resolver, attesterA, attest } = await setup(V);
      const uid = await attest(attesterA, RULE_A);
      await resolver.setAttesterLevel(attesterA.address, 0);
      await resolver.setAttesterLevel(attesterA.address, 2);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uid)).to.be.revertedWithCustomError(resolver, "AttesterAuthorizationInvalidated");
      expect(await resolver.attesterLevelGeneration(attesterA.address, 1)).to.equal(1n);
    });

    it(`R10-${V}: after remove and re-add, a fresh attestation finalizes; the old one does not`, async function () {
      const { resolver, attesterA, alice, attest } = await setup(V);
      const old = await attest(attesterA);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await resolver.setRuleAttester(RULE_A, attesterA.address, true);
      const fresh = await attest(attesterA);
      await advance(CHALLENGE);
      await expect(resolver.finalize(old)).to.be.revertedWithCustomError(resolver, "AttesterAuthorizationInvalidated");
      await expect(resolver.finalize(fresh)).to.emit(resolver, "GrantFinalized");
      expect(await resolver.validEarnedXP(alice.address)).to.equal(100n);
      expect(await resolver.grantAttesterGeneration(fresh)).to.equal(1n);
    });

    it(`R11-${V}: a later removal does not touch VALID grants; a governance revoke subtracts XP once`, async function () {
      const { resolver, attesterA, alice, attest, status } = await setup(V);
      const uid = await attest(attesterA);
      await advance(CHALLENGE);
      await resolver.finalize(uid);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      expect(await status(uid)).to.equal(VALID);
      expect(await resolver.validEarnedXP(alice.address)).to.equal(100n);
      await resolver.governanceRevoke(uid, ethers.id("sec03.reason"));
      expect(await status(uid)).to.equal(REVOKED);
      expect(await resolver.validEarnedXP(alice.address)).to.equal(0n);
      await expect(resolver.governanceRevoke(uid, ethers.id("sec03.reason"))).to.be.revertedWithCustomError(resolver, "BadGrantStatus");
    });

    it(`R12-${V}: a paused finalize is Paused; after unpausing, a removed attester's grant is invalidated`, async function () {
      const { resolver, attesterA, attest } = await setup(V);
      const uid = await attest(attesterA);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await advance(CHALLENGE);
      await resolver.setPaused(true);
      await expect(resolver.finalize(uid)).to.be.revertedWithCustomError(resolver, "Paused");
      await resolver.setPaused(false);
      await expect(resolver.finalize(uid)).to.be.revertedWithCustomError(resolver, "AttesterAuthorizationInvalidated");
    });

    it(`R13-${V}: the 6-field grants() getter and the Registry's required shape stay; the new getters exist`, async function () {
      const { owner, core, resolver, attesterA, alice, attest } = await setup(V);
      const uid = await attest(attesterA);
      const g = await resolver.grants(uid);
      expect(g.length).to.equal(6);
      expect([g.recipient, g.ruleId, g.amount, g.attester, g.status]).to.deep.equal([alice.address, RULE_A, 100n, attesterA.address, PENDING]);
      expect(await resolver.grantAttesterGeneration(uid)).to.equal(0n);
      expect(await resolver.grantLevelGeneration(uid)).to.equal(0n);
      const registry = await (await ethers.getContractFactory("TrustedXPSourceRegistryV02")).deploy(await core.getAddress(), owner.address);
      await registry.waitForDeployment();
      await registry.proposePolicy(await resolver.getAddress(), ethers.keccak256(await ethers.provider.getCode(await resolver.getAddress())), owner.address);
      await registry.activatePolicy();
      await registry.setPaused(false);
      expect(await registry.totalXP(alice.address)).to.equal(await resolver.totalXP(alice.address));
    });

    it(`R14-${V}: SEC-04 OPEN — an EAS-delegated attestation signed before a removal is still accepted after re-adding (documented residual risk)`, async function () {
      const { resolver, attesterA, alice, signDelegated, submitDelegated } = await setup(V);
      const signedBefore = await signDelegated(attesterA);
      await resolver.setRuleAttester(RULE_A, attesterA.address, false);
      await resolver.setRuleAttester(RULE_A, attesterA.address, true);
      // The residual behaviour, asserted as it is today: SEC-03 protects accepted grants, not
      // signatures that were never submitted. See SEC-04 in docs/security/p0-sec03-eas-resolvers/.
      const uid = await submitDelegated(signedBefore);
      expect(await resolver.grantAttesterGeneration(uid)).to.equal(1n);
      await advance(CHALLENGE);
      await expect(resolver.finalize(uid)).to.emit(resolver, "GrantFinalized");
      expect(await resolver.validEarnedXP(alice.address)).to.equal(100n);
    });
  });
}

describe("P0 SEC-03 — AgentXPResolverV01 finalize re-checks the attester and the agent binding (A01-A05)", function () {
  const AGENT_HIGH = ethers.id("sec03.agent.rule-high");
  async function agentSetup() {
    const s = await agentStack.setup();
    const agentId = await s.newBoundAgent(s.op, s.w1);
    return { ...s, agentId };
  }

  it("A01: a pending agent grant whose attester was removed cannot finalize, and adds no agent XP", async function () {
    const { gov, agentRes, attCI, w1, agentId, attest } = await agentSetup();
    const uid = await attest(attCI, agentId, w1.address);
    await agentRes.connect(gov).setRuleAttester(agentStack.RULE, attCI.address, false);
    await agentStack.advance(CHALLENGE);
    await expect(agentRes.finalize(uid)).to.be.revertedWithCustomError(agentRes, "AttesterAuthorizationInvalidated");
    expect(await agentRes.totalAgentXP(agentId)).to.equal(0n);
  });

  it("A02: while the agent is suspended finalize is AgentBindingInvalidated; after reinstatement it finalizes (finalize-time check)", async function () {
    const { gov, binding, agentRes, attCI, w1, agentId, attest } = await agentSetup();
    const uid = await attest(attCI, agentId, w1.address);
    await binding.connect(gov).setSuspended(agentId, true, ethers.id("sec03.suspend"));
    await agentStack.advance(CHALLENGE);
    await expect(agentRes.finalize(uid)).to.be.revertedWithCustomError(agentRes, "AgentBindingInvalidated");
    expect((await agentRes.grants(uid)).status).to.equal(PENDING);
    await binding.connect(gov).setSuspended(agentId, false, ethers.id("sec03.reinstate"));
    await expect(agentRes.finalize(uid)).to.emit(agentRes, "GrantFinalized");
    expect(await agentRes.totalAgentXP(agentId)).to.equal(400n);
  });

  it("A03: after the agent is re-bound (new epoch) its earlier pending grant is AgentBindingInvalidated", async function () {
    const { op, binding, agentRes, attCI, w1, agentId, attest } = await agentSetup();
    const uid = await attest(attCI, agentId, w1.address);
    await binding.connect(op).unbind(agentId);
    await binding.connect(op).bind(agentId);
    expect((await binding.getBinding(agentId)).epoch).to.equal(2n);
    expect(await binding.isActive(agentId)).to.equal(true);
    await agentStack.advance(CHALLENGE);
    await expect(agentRes.finalize(uid)).to.be.revertedWithCustomError(agentRes, "AgentBindingInvalidated");
    expect(await agentRes.totalAgentXP(agentId)).to.equal(0n);
  });

  it("A04: a level drop 2 -> 1 invalidates a pending high-trust agent grant, also after the level is restored", async function () {
    const { gov, agentRes, attCI, w1, agentId, attest } = await agentSetup();
    await agentRes.connect(gov).registerRule(AGENT_HIGH, 600, 100);
    await agentRes.connect(gov).setAttesterLevel(attCI.address, 2);
    await agentRes.connect(gov).setRuleAttester(AGENT_HIGH, attCI.address, true);
    const uid = await attest(attCI, agentId, w1.address, { rule: AGENT_HIGH });
    await agentRes.connect(gov).setAttesterLevel(attCI.address, 1);
    await agentRes.connect(gov).setAttesterLevel(attCI.address, 2);
    await agentStack.advance(CHALLENGE);
    await expect(agentRes.finalize(uid)).to.be.revertedWithCustomError(agentRes, "AttesterAuthorizationInvalidated");
    expect(await agentRes.totalAgentXP(agentId)).to.equal(0n);
  });

  it("A05: without any change an agent grant finalizes and counts for the current epoch", async function () {
    const { agentRes, attCI, w1, agentId, attest } = await agentSetup();
    const uid = await attest(attCI, agentId, w1.address);
    await agentStack.advance(CHALLENGE);
    await expect(agentRes.finalize(uid)).to.emit(agentRes, "GrantFinalized");
    expect(await agentRes.totalAgentXP(agentId)).to.equal(400n);
  });
});
