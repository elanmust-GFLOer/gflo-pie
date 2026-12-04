const { expect } = require("chai");
const { ethers } = require("hardhat");

// P0 SEC-02: a signature an attestor made before losing authorization for a rule must stay unusable
// after the attestor is re-authorized. The proof signs the attestor's epoch for the rule
// (attestorGeneration(ruleId, attestor)); submit rejects any other epoch with StaleAttestorEpoch.
// The EIP-712 domain is "GFLO XP Evidence" version "2". Scenarios E01-E09 of
// docs/security/p0-sec01-sec02/SEC-02-DESIGN.md; B11 (sec01-regression) and the release gate cover
// the base case. tests-v02/mutation/sec02-mutations.cjs checks that these scenarios kill the
// relevant mutants.

const { CHALLENGE, TYPES, advance, latest, DAY, setup } = require("../sec-fixtures/xppolicy-v03.cjs");

const TYPE_STRING = "GFLOEvidence(address recipient,bytes32 ruleId,bytes32 eventId,bytes32 evidenceDigest,uint256 nonce,uint64 issuedAt,uint64 validUntil,uint256 attestorEpoch)";
// The pre-SEC-02 (domain version "1") struct, for the format-mixing scenario.
const TYPES_V1 = { GFLOEvidence: TYPES.GFLOEvidence.filter((f) => f.name !== "attestorEpoch") };

describe("P0 SEC-02 — XPPolicyV03 signed attestor epoch (E01-E09)", function () {
  it("E01: after remove and re-add, a proof signed for the new epoch is accepted and finalizes", async function () {
    const { policy, RULE_A, attestorA, alice, proof, submit } = await setup();
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await policy.setAttestor(RULE_A, attestorA.address, true);
    const x = await proof(RULE_A, attestorA);
    expect(x.p.attestorEpoch).to.equal(1n);
    const id = await submit(x);
    expect(await policy.grantAttestorGeneration(id)).to.equal(1n);
    await advance(CHALLENGE);
    await expect(policy.finalize(id)).to.emit(policy, "GrantFinalized");
    expect(await policy.validEarnedXP(alice.address)).to.equal(100n);
  });

  it("E02: a signature in the old format (domain version 1, or the struct without the epoch) is InvalidProof", async function () {
    const { policy, verifier, domain, RULE_A, attestorA, proof } = await setup();
    const x = await proof(RULE_A, attestorA);
    const { attestorEpoch, ...v1 } = x.p;
    const variants = [
      [{ ...domain, version: "1" }, TYPES_V1, v1], // the complete pre-SEC-02 format
      [{ ...domain, version: "1" }, TYPES, x.p],   // the new struct in the old domain
      [domain, TYPES_V1, v1],                      // the old struct in the new domain
    ];
    for (const [d, t, value] of variants) {
      const sig = await attestorA.signTypedData(d, t, value);
      await expect(policy.connect(verifier).submit(x.p, attestorA.address, sig)).to.be.revertedWithCustomError(policy, "InvalidProof");
    }
    expect(attestorEpoch).to.equal(0n);
    // The correctly signed v2 proof is still accepted afterwards: nothing was consumed.
    await expect(policy.connect(verifier).submit(x.p, attestorA.address, x.sig)).to.emit(policy, "GrantPending");
  });

  it("E03: a correctly signed proof carrying a future epoch is StaleAttestorEpoch", async function () {
    const { policy, verifier, RULE_A, attestorA, proof } = await setup();
    const x = await proof(RULE_A, attestorA, { attestorEpoch: 1n });
    expect(await policy.attestorGeneration(RULE_A, attestorA.address)).to.equal(0n);
    await expect(policy.connect(verifier).submit(x.p, attestorA.address, x.sig)).to.be.revertedWithCustomError(policy, "StaleAttestorEpoch");
  });

  it("E04: epochs are per rule: revoking and re-adding on rule A leaves rule B's earlier signature valid", async function () {
    const { policy, verifier, RULE_A, RULE_B, attestorA, alice, proof, submit } = await setup();
    await policy.setAttestor(RULE_B, attestorA.address, true);
    const a = await proof(RULE_A, attestorA);
    const b = await proof(RULE_B, attestorA);
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await policy.setAttestor(RULE_A, attestorA.address, true);
    await expect(policy.connect(verifier).submit(a.p, attestorA.address, a.sig)).to.be.revertedWithCustomError(policy, "StaleAttestorEpoch");
    const id = await submit(b);
    await advance(CHALLENGE);
    await expect(policy.finalize(id)).to.emit(policy, "GrantFinalized");
    expect(await policy.validEarnedXP(alice.address)).to.equal(100n);
    expect(await policy.attestorGeneration(RULE_A, attestorA.address)).to.equal(1n);
    expect(await policy.attestorGeneration(RULE_B, attestorA.address)).to.equal(0n);
  });

  it("E05: the epoch is signed: an old signature with its epoch field rewritten to the current epoch is InvalidProof", async function () {
    // The attestor is a key-holding wallet that signs the policy's own proofDigest, as the RT5B
    // runners do, so this scenario does not depend on an off-chain encoder agreeing with the policy.
    const { policy, verifier, RULE_A, alice } = await setup();
    const wallet = ethers.Wallet.createRandom();
    await policy.setAttestor(RULE_A, wallet.address, true);
    const t = BigInt(await latest());
    const base = { recipient: alice.address, ruleId: RULE_A, issuedAt: t, validUntil: t + BigInt(30 * DAY) };
    const old = { ...base, eventId: ethers.id("sec02.e05.old"), evidenceDigest: ethers.id("sec02.e05.old.ev"), nonce: 501n, attestorEpoch: 0n };
    const oldSig = wallet.signingKey.sign(await policy.proofDigest(old)).serialized;
    await policy.setAttestor(RULE_A, wallet.address, false);
    await policy.setAttestor(RULE_A, wallet.address, true);
    await expect(policy.connect(verifier).submit({ ...old, attestorEpoch: 1n }, wallet.address, oldSig))
      .to.be.revertedWithCustomError(policy, "InvalidProof");
    // Control: the same signing method works for a proof signed in the current epoch.
    const fresh = { ...base, eventId: ethers.id("sec02.e05.fresh"), evidenceDigest: ethers.id("sec02.e05.fresh.ev"), nonce: 502n, attestorEpoch: 1n };
    const freshSig = wallet.signingKey.sign(await policy.proofDigest(fresh)).serialized;
    await expect(policy.connect(verifier).submit(fresh, wallet.address, freshSig)).to.emit(policy, "GrantPending");
  });

  it("E06: proofDigest is the EIP-712 v2 hash of the 8-field GFLOEvidence; the typehash and domain match", async function () {
    const { policy, domain, RULE_A, attestorA, proof } = await setup();
    const x = await proof(RULE_A, attestorA);
    expect(await policy.proofDigest(x.p)).to.equal(ethers.TypedDataEncoder.hash(domain, TYPES, x.p));
    expect(await policy.PROOF_TYPEHASH()).to.equal(ethers.id(TYPE_STRING));
    const d = await policy.eip712Domain();
    expect([d.name, d.version, d.chainId, d.verifyingContract]).to.deep.equal(["GFLO XP Evidence", "2", domain.chainId, domain.verifyingContract]);
  });

  it("E07: re-confirming an attestor (true -> true) keeps the epoch; an earlier signature is still accepted", async function () {
    const { policy, RULE_A, attestorA, proof, submit } = await setup();
    const x = await proof(RULE_A, attestorA);
    await policy.setAttestor(RULE_A, attestorA.address, true);
    expect(await policy.attestorGeneration(RULE_A, attestorA.address)).to.equal(0n);
    const id = await submit(x);
    await advance(CHALLENGE);
    await expect(policy.finalize(id)).to.emit(policy, "GrantFinalized");
  });

  it("E08: a stale-epoch rejection consumes nothing; the same event, evidence and nonce re-signed for the current epoch are accepted", async function () {
    const { policy, verifier, RULE_A, attestorA, alice, proof } = await setup();
    const stale = await proof(RULE_A, attestorA);
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await policy.setAttestor(RULE_A, attestorA.address, true);
    await expect(policy.connect(verifier).submit(stale.p, attestorA.address, stale.sig)).to.be.revertedWithCustomError(policy, "StaleAttestorEpoch");
    expect(await policy.claimsPerRule(alice.address, RULE_A)).to.equal(0n);
    const again = await proof(RULE_A, attestorA, { eventId: stale.p.eventId, evidenceDigest: stale.p.evidenceDigest, nonce: stale.p.nonce, attestorEpoch: 1n });
    await expect(policy.connect(verifier).submit(again.p, attestorA.address, again.sig)).to.emit(policy, "GrantPending");
    expect(await policy.claimsPerRule(alice.address, RULE_A)).to.equal(1n);
  });

  it("E09: a removed attestor is InvalidAttestor whatever epoch its proof carries", async function () {
    const { policy, verifier, RULE_A, attestorA, proof } = await setup();
    await policy.setAttestor(RULE_A, attestorA.address, false);
    for (const attestorEpoch of [0n, 1n]) {
      const x = await proof(RULE_A, attestorA, { attestorEpoch });
      await expect(policy.connect(verifier).submit(x.p, attestorA.address, x.sig)).to.be.revertedWithCustomError(policy, "InvalidAttestor");
    }
  });
});
