const { expect } = require("chai");
const { ethers } = require("hardhat");

// P0 SEC-01: a PENDING grant must not finalize after its attestor lost authorization for the rule
// at any time since submission (generation per (ruleId, attestor), snapshotted at submit).
// Scenarios B01-B15 of docs/security/p0-sec01-sec02/README.md (from the PR #24 regression plan).
// B11 was the residual SEC-02 risk; since the SEC-02 fix (signed attestor epoch, EIP-712 version "2")
// it asserts the rejection. The SEC-02 scenarios E01-E09 are in XPPolicyV03.sec02-epoch.cjs.

const { CHALLENGE, DAY, PENDING, VALID, REVOKED, latest, advance, nextBlockAt, setup } = require("../sec-fixtures/xppolicy-v03.cjs");

describe("P0 SEC-01 — XPPolicyV03 attestor revocation invalidates pending grants (B01-B15)", function () {
  it("B01: a pending grant whose attestor was removed cannot finalize, and grants no XP", async function () {
    const { policy, RULE_A, attestorA, alice, proof, submit, status } = await setup();
    const id = await submit(await proof(RULE_A, attestorA));
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await advance(CHALLENGE);
    await expect(policy.finalize(id)).to.be.revertedWithCustomError(policy, "AttestorAuthorizationInvalidated");
    expect(await status(id)).to.equal(PENDING);
    expect(await policy.validEarnedXP(alice.address)).to.equal(0n);
  });

  it("B02: removing and re-adding the attestor still invalidates the earlier pending grant", async function () {
    const { policy, RULE_A, attestorA, alice, proof, submit } = await setup();
    const id = await submit(await proof(RULE_A, attestorA));
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await policy.setAttestor(RULE_A, attestorA.address, true);
    await advance(CHALLENGE);
    await expect(policy.finalize(id)).to.be.revertedWithCustomError(policy, "AttestorAuthorizationInvalidated");
    expect(await policy.validEarnedXP(alice.address)).to.equal(0n);
    expect(await policy.attestorGeneration(RULE_A, attestorA.address)).to.equal(1n);
    expect(await policy.grantAttestorGeneration(id)).to.equal(0n);
  });

  it("B03: without removal a grant finalizes exactly at its deadline, once", async function () {
    const { policy, RULE_A, attestorA, alice, proof, submit, status } = await setup();
    const id = await submit(await proof(RULE_A, attestorA));
    await nextBlockAt(Number((await policy.grants(id)).finalizesAt));
    await expect(policy.finalize(id)).to.emit(policy, "GrantFinalized").withArgs(id, alice.address, 100);
    expect(await status(id)).to.equal(VALID);
    expect(await policy.validEarnedXP(alice.address)).to.equal(100n);
    await expect(policy.finalize(id)).to.be.revertedWithCustomError(policy, "BadGrantStatus");
  });

  it("B04: finalizing one second early is TooEarly", async function () {
    const { policy, RULE_A, attestorA, proof, submit } = await setup();
    const id = await submit(await proof(RULE_A, attestorA));
    await nextBlockAt(Number((await policy.grants(id)).finalizesAt) - 1);
    await expect(policy.finalize(id)).to.be.revertedWithCustomError(policy, "TooEarly");
  });

  it("B05: revoking an attestor for rule A leaves its grant under rule B valid", async function () {
    const { policy, RULE_A, RULE_B, attestorA, alice, proof, submit } = await setup();
    await policy.setAttestor(RULE_B, attestorA.address, true);
    const idA = await submit(await proof(RULE_A, attestorA));
    const idB = await submit(await proof(RULE_B, attestorA));
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await advance(CHALLENGE);
    await expect(policy.finalize(idA)).to.be.revertedWithCustomError(policy, "AttestorAuthorizationInvalidated");
    await expect(policy.finalize(idB)).to.emit(policy, "GrantFinalized");
    expect(await policy.validEarnedXP(alice.address)).to.equal(100n);
    expect(await policy.attestorGeneration(RULE_A, attestorA.address)).to.equal(1n);
    expect(await policy.attestorGeneration(RULE_B, attestorA.address)).to.equal(0n);
  });

  it("B06: re-confirming an attestor (true -> true) changes no generation; the grant finalizes", async function () {
    const { policy, RULE_A, attestorA, proof, submit } = await setup();
    const id = await submit(await proof(RULE_A, attestorA));
    await policy.setAttestor(RULE_A, attestorA.address, true);
    expect(await policy.attestorGeneration(RULE_A, attestorA.address)).to.equal(0n);
    await advance(CHALLENGE);
    await expect(policy.finalize(id)).to.emit(policy, "GrantFinalized");
  });

  it("B07: revoking attestor A leaves attestor B's grant under the same rule valid", async function () {
    const { policy, RULE_A, attestorA, attestorB, alice, proof, submit } = await setup();
    await policy.setAttestor(RULE_A, attestorB.address, true);
    const idA = await submit(await proof(RULE_A, attestorA));
    const idB = await submit(await proof(RULE_A, attestorB));
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await advance(CHALLENGE);
    await expect(policy.finalize(idA)).to.be.revertedWithCustomError(policy, "AttestorAuthorizationInvalidated");
    await expect(policy.finalize(idB)).to.emit(policy, "GrantFinalized");
    expect(await policy.validEarnedXP(alice.address)).to.equal(100n);
  });

  it("B08: after remove and re-add, a fresh proof (new event, evidence and nonce) finalizes", async function () {
    const { policy, RULE_A, attestorA, alice, proof, submit } = await setup();
    const old = await submit(await proof(RULE_A, attestorA));
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await policy.setAttestor(RULE_A, attestorA.address, true);
    const fresh = await submit(await proof(RULE_A, attestorA));
    await advance(CHALLENGE);
    await expect(policy.finalize(old)).to.be.revertedWithCustomError(policy, "AttestorAuthorizationInvalidated");
    await expect(policy.finalize(fresh)).to.emit(policy, "GrantFinalized");
    expect(await policy.validEarnedXP(alice.address)).to.equal(100n);
    expect(await policy.grantAttestorGeneration(fresh)).to.equal(1n);
  });

  it("B09: the owner can revoke a pending grant while the policy is paused; no XP changes", async function () {
    const { policy, RULE_A, attestorA, alice, proof, submit, status } = await setup();
    const id = await submit(await proof(RULE_A, attestorA));
    await policy.setPaused(true);
    await expect(policy.revoke(id, ethers.id("sec01.reason"))).to.emit(policy, "GrantRevoked");
    expect(await status(id)).to.equal(REVOKED);
    expect(await policy.validEarnedXP(alice.address)).to.equal(0n);
  });

  it("B10: removing an attestor does not touch VALID grants; an explicit revoke subtracts XP once", async function () {
    const { policy, RULE_A, attestorA, alice, proof, submit, status } = await setup();
    const id = await submit(await proof(RULE_A, attestorA));
    await advance(CHALLENGE);
    await policy.finalize(id);
    await policy.setAttestor(RULE_A, attestorA.address, false);
    expect(await status(id)).to.equal(VALID);
    expect(await policy.validEarnedXP(alice.address)).to.equal(100n);
    await policy.revoke(id, ethers.id("sec01.reason"));
    expect(await policy.validEarnedXP(alice.address)).to.equal(0n);
    await expect(policy.revoke(id, ethers.id("sec01.reason"))).to.be.revertedWithCustomError(policy, "BadGrantStatus");
  });

  it("B11: an unsubmitted signature from before a revocation is rejected after re-adding (StaleAttestorEpoch, SEC-02 fixed)", async function () {
    const { policy, verifier, RULE_A, attestorA, alice, proof } = await setup();
    const signedBefore = await proof(RULE_A, attestorA);
    expect(signedBefore.p.attestorEpoch).to.equal(0n);
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await policy.setAttestor(RULE_A, attestorA.address, true);
    expect(await policy.attestorGeneration(RULE_A, attestorA.address)).to.equal(1n);
    await expect(policy.connect(verifier).submit(signedBefore.p, attestorA.address, signedBefore.sig))
      .to.be.revertedWithCustomError(policy, "StaleAttestorEpoch");
    expect(await policy.validEarnedXP(alice.address)).to.equal(0n);
    expect(await policy.claimsPerRule(alice.address, RULE_A)).to.equal(0n);
  });

  it("B12: reusing an event, evidence or nonce is Replay and refunds no quota", async function () {
    const { policy, RULE_A, attestorA, alice, proof, submit } = await setup();
    const first = await proof(RULE_A, attestorA);
    await submit(first);
    const day = BigInt(Math.floor((await latest()) / DAY));
    const before = [await policy.claimsPerRule(alice.address, RULE_A), await policy.dailyXP(alice.address, day)];
    for (const over of [{ eventId: first.p.eventId }, { evidenceDigest: first.p.evidenceDigest }, { nonce: first.p.nonce }]) {
      const x = await proof(RULE_A, attestorA, over);
      await expect(policy.connect((await ethers.getSigners())[1]).submit(x.p, attestorA.address, x.sig)).to.be.revertedWithCustomError(policy, "Replay");
    }
    expect([await policy.claimsPerRule(alice.address, RULE_A), await policy.dailyXP(alice.address, day)]).to.deep.equal(before);
  });

  it("B13: the 7-field grants() getter and the Registry's required shape stay; the new getters exist", async function () {
    const { owner, core, policy, RULE_A, attestorA, alice, proof, submit } = await setup();
    const id = await submit(await proof(RULE_A, attestorA));
    const g = await policy.grants(id);
    expect(g.length).to.equal(7);
    expect([g.recipient, g.ruleId, g.amount, g.attestor]).to.deep.equal([alice.address, RULE_A, 100n, attestorA.address]);
    expect(await policy.attestorGeneration(RULE_A, attestorA.address)).to.equal(0n);
    expect(await policy.grantAttestorGeneration(id)).to.equal(0n);
    // TrustedXPSourceRegistryV02 pins the policy by codehash and checks pie() and owner(): a fresh
    // deployment of the patched policy is accepted under its own (new) codehash.
    const registry = await (await ethers.getContractFactory("TrustedXPSourceRegistryV02")).deploy(await core.getAddress(), owner.address);
    await registry.waitForDeployment();
    const code = await ethers.provider.getCode(await policy.getAddress());
    await registry.proposePolicy(await policy.getAddress(), ethers.keccak256(code), owner.address);
    await registry.activatePolicy();
    await registry.setPaused(false);
    expect(await registry.totalXP(alice.address)).to.equal(25n);
  });

  it("B14: a paused finalize is Paused; after unpausing, a revoked attestor's grant is invalidated", async function () {
    const { policy, RULE_A, attestorA, proof, submit } = await setup();
    const id = await submit(await proof(RULE_A, attestorA));
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await advance(CHALLENGE);
    await policy.setPaused(true);
    await expect(policy.finalize(id)).to.be.revertedWithCustomError(policy, "Paused");
    await policy.setPaused(false);
    await expect(policy.finalize(id)).to.be.revertedWithCustomError(policy, "AttestorAuthorizationInvalidated");
  });

  it("B15: a proof that expires after submission but before the challenge ends still finalizes", async function () {
    const { policy, RULE_A, attestorA, alice, proof, submit } = await setup();
    const t = await latest();
    const id = await submit(await proof(RULE_A, attestorA, { validUntil: BigInt(t + DAY) }));
    await advance(CHALLENGE);
    expect(await latest()).to.be.greaterThan(t + DAY);
    await expect(policy.finalize(id)).to.emit(policy, "GrantFinalized");
    expect(await policy.validEarnedXP(alice.address)).to.equal(100n);
  });
});
