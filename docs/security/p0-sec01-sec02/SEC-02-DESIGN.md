# SEC-02 design: a signed attestor epoch and EIP-712 version 2 (PROPOSED)

**Status: PROPOSED.**
- There is no code for this yet. The owner chose this direction on 2026-12-03, and the implementation follows only after this document is approved.
- The implementation PR must turn the SEC-02 release gate green (`tests-v02/release-gate/XPPolicyV03.sec02-gate.cjs`), without weakening it.

## The problem

SEC-01 protects grants that were already **submitted**. It does not protect signatures that were **made but not yet submitted**. Today the following sequence still works, and scenario B11 asserts it:

1. Attestor A signs a `GFLOEvidence` proof.
2. The owner removes A from rule R, for example because A's key is suspected. Later A is re-added: legitimately, or by mistake on a compromised address.
3. Anyone holding the old signature submits it before its `validUntil`. The grant snapshots the **current** generation, so SEC-01's finalize check passes, and the XP is paid.

The guidance says a compromised address must never be re-authorized. That is a procedure, not a control. A pause-and-resume of an honest attestor also revives every signature it made before the pause.

## The goal

After any revocation of `(ruleId, attestor)`, every signature made under an earlier authorization must be unusable. The check happens at `submit`, not only at `finalize`. Signatures made within the current authorization stay valid.

## The design

1. **The proof carries the epoch it was signed under.**
   ```solidity
   struct Proof { address recipient; bytes32 ruleId; bytes32 eventId; bytes32 evidenceDigest;
                  uint256 nonce; uint64 issuedAt; uint64 validUntil; uint256 attestorEpoch; }
   bytes32 public constant PROOF_TYPEHASH = keccak256(
     "GFLOEvidence(address recipient,bytes32 ruleId,bytes32 eventId,bytes32 evidenceDigest,uint256 nonce,uint64 issuedAt,uint64 validUntil,uint256 attestorEpoch)");
   ```
   The epoch is the existing SEC-01 counter, `attestorGeneration[ruleId][attestor]`, read by the signer through its public getter before signing.
2. **`submit` rejects a stale epoch,** right after the allowlist check and before the signature check:
   `if (proof.attestorEpoch != attestorGeneration[proof.ruleId][attestor]) revert StaleAttestorEpoch();`
3. **The EIP-712 domain version moves from `"1"` to `"2"`.** A v1 signature then fails structurally: it is a different domain and a different struct. Signing tools cannot mix the two formats by accident.
4. **SEC-01 stays.** The `finalize` checks still cover grants submitted before a revocation.

**Why this closes SEC-02:**
- The generation increments on every real `true → false` change.
- After a revocation and a re-add, the current epoch is greater than the one any older signature carries, so `submit` rejects it.
- Within one authorization period the epoch is constant, so normal signing is unaffected.

**Edge cases:**
- **Re-confirming (`true → true`):** no epoch change, so signatures stay valid. This matches scenario B06.
- **Several rules:** each rule has its own epoch, so revoking on rule A does not touch rule B. This is B05's analogue.
- **ERC-1271 attestors** (for example the experimental `GFLOSourceBoundAttestorV01`) must sign the new struct. Their behaviour is otherwise unchanged.
- **These stay as they are:**
  - event, evidence and nonce replay protection;
  - the quotas;
  - the owner's `revoke`;
  - the challenge period.
- **Cost:** one extra storage read in `submit`.

## Compatibility and migration

- **This is a breaking change for signers.** Every component that produces `GFLOEvidence` signatures must add `attestorEpoch` and use domain version `"2"`. The inventory of signers is an open question, see below.
- **The Registry shape is unaffected:**
  - `TrustedXPSourceRegistryV02` checks only `pie()`, `owner()`, `totalXP()` and the codehash.
  - The codehash changes, so the new deployment needs its own Registry approval.
- **No state migrates.** It is a new deployment. Existing grants on any old deployment keep their old rules.

## Alternatives considered

- **A per-attestor nonce floor raised on revocation.** This needs strictly increasing nonces per attestor, and it breaks parallel or out-of-order signing. Rejected.
- **Short `validUntil` windows only.** This shrinks the window but does not close it. At most a complement.
- **Accepting the residual risk in an isolated lab only.** The owner did not choose this.

## Tests the implementation PR must bring

- **The release gate** turns green as it is.
- **B11 flips** to "rejected with `StaleAttestorEpoch`", and is renamed.
- **New scenarios:**
  - a signature made in the new epoch after a re-add is accepted;
  - a v1-format signature is rejected;
  - a proof with a future epoch is rejected;
  - per-rule epochs: revoking on rule A leaves rule B's signatures valid.
- **New mutation gates:**
  - skipping the epoch check must turn the release gate red;
  - an epoch not scoped by rule must fail the per-rule scenario.
- **Unchanged:** B01–B10 and B12–B15 keep passing, and the SEC-01 mutation gates stay as they are.

## Open questions for the owner

1. Should an explicit "rotate" also bump the epoch without a revocation (`true → true`)? This design says no.
2. Is the EIP-712 version string `"2"` acceptable?
3. Which components sign `GFLOEvidence` today (keeper, bridge, `GFLOSourceBoundAttestorV01`, scripts)? They all need the new format.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
