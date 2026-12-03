const { expect } = require("chai");
const { ethers } = require("hardhat");
const { setup } = require("../sec-fixtures/xppolicy-v03.cjs");

// P0 SEC-02 release gate. It asserts the FIXED behaviour and therefore FAILS while SEC-02 is open:
// a signature an attestor made before losing authorization must not be usable after the attestor is
// re-authorized. It is not part of `npm test`; .github/workflows/p0-security.yml runs it as the
// security-release-gate job. It turns green only when SEC-02 is fixed in the contract (see
// docs/security/p0-sec01-sec02/SEC-02-DESIGN.md). Never weaken it to get green.
describe("P0 SEC-02 release gate — XPPolicyV03", function () {
  it("rejects an unsubmitted signature made before the attestor's revocation, after re-authorization", async function () {
    const { policy, verifier, RULE_A, attestorA, proof } = await setup();
    const signedBefore = await proof(RULE_A, attestorA);
    await policy.setAttestor(RULE_A, attestorA.address, false);
    await policy.setAttestor(RULE_A, attestorA.address, true);
    await expect(policy.connect(verifier).submit(signedBefore.p, attestorA.address, signedBefore.sig)).to.be.reverted;
  });
});
