// Shared fixture for the P0 SEC-01 regression tests, the SEC-02 epoch scenarios and the SEC-02
// release gate (not a test file). Proofs are signed as GFLOEvidence in EIP-712 domain version "2",
// over the attestor epoch read from the policy at signing time (attestorGeneration(ruleId, signer)).
const { ethers } = require("hardhat");

const DAY = 24 * 60 * 60;
const CHALLENGE = 3 * DAY;
const PENDING = 1n, VALID = 2n, REVOKED = 3n;
const TYPES = {
  GFLOEvidence: [
    { name: "recipient", type: "address" },
    { name: "ruleId", type: "bytes32" },
    { name: "eventId", type: "bytes32" },
    { name: "evidenceDigest", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "issuedAt", type: "uint64" },
    { name: "validUntil", type: "uint64" },
    { name: "attestorEpoch", type: "uint256" },
  ],
};

const latest = async () => (await ethers.provider.getBlock("latest")).timestamp;
const advance = async (seconds) => {
  await ethers.provider.send("evm_increaseTime", [seconds]);
  await ethers.provider.send("evm_mine", []);
};
const nextBlockAt = (ts) => ethers.provider.send("evm_setNextBlockTimestamp", [ts]);

async function setup() {
  const [owner, verifier, attestorA, attestorB, alice] = await ethers.getSigners();
  const core = await (await ethers.getContractFactory("PIECoreIgnitionV01")).deploy(owner.address);
  await core.waitForDeployment();
  await core.connect(alice).createIdentity(1);
  const policy = await (await ethers.getContractFactory("XPPolicyV03")).deploy(await core.getAddress(), owner.address);
  await policy.waitForDeployment();
  await policy.setVerifierRole(verifier.address, 2);
  const RULE_A = ethers.id("gflo.sec01.rule-A");
  const RULE_B = ethers.id("gflo.sec01.rule-B");
  await policy.registerRule(RULE_A, 100, 10);
  await policy.registerRule(RULE_B, 100, 10);
  await policy.setAttestor(RULE_A, attestorA.address, true);
  const domain = {
    name: "GFLO XP Evidence",
    version: "2",
    chainId: (await ethers.provider.getNetwork()).chainId,
    verifyingContract: await policy.getAddress(),
  };
  let n = 0;
  // A fresh, unique, signed proof (event, evidence and nonce never reused unless overridden). The
  // attestor signs the epoch it currently holds for the rule, as a real signer reads it before signing.
  async function proof(ruleId, signer, over = {}) {
    n += 1;
    const t = await latest();
    const p = {
      recipient: alice.address, ruleId,
      eventId: ethers.id(`sec01.event.${n}`), evidenceDigest: ethers.id(`sec01.evidence.${n}`),
      nonce: BigInt(n), issuedAt: BigInt(t), validUntil: BigInt(t + 30 * DAY),
      attestorEpoch: await policy.attestorGeneration(ruleId, signer.address), ...over,
    };
    return { p, signer, sig: await signer.signTypedData(domain, TYPES, p) };
  }
  async function submit(x) {
    const receipt = await (await policy.connect(verifier).submit(x.p, x.signer.address, x.sig)).wait();
    const ev = receipt.logs.map((l) => { try { return policy.interface.parseLog(l); } catch { return null; } }).find((e) => e && e.name === "GrantPending");
    return ev.args.claimId;
  }
  const status = async (id) => (await policy.grants(id)).status;
  return { owner, verifier, attestorA, attestorB, alice, core, policy, domain, RULE_A, RULE_B, proof, submit, status };
}

module.exports = { DAY, CHALLENGE, PENDING, VALID, REVOKED, TYPES, latest, advance, nextBlockAt, setup };
