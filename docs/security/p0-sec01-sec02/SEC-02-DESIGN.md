# SEC-02 design: a signed attestor epoch and EIP-712 version 2 (IMPLEMENTED, in review)

**Status: IMPLEMENTED on this branch; in review.**
- The owner chose this direction on 2026-12-03 and approved the implementation the same day, after #50 merged.
- The implementation is in `contracts/XPPolicyV03.sol`. The SEC-02 release gate (`tests-v02/release-gate/XPPolicyV03.sec02-gate.cjs`) now passes, **unchanged**.
- See [Decisions](#decisions) for the three questions this document left open, and [Implementation and evidence](#implementation-and-evidence) for the tests and mutation gates.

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
- **A compromised key is still never safe to re-add.** The epoch protects against signatures an honest attestor made before its revocation. The holder of a stolen key can sign for any epoch, including a future one (E03 shows a future epoch is rejected only until the epoch catches up). The rule stays: a compromised address is never re-authorized; authorize a new key instead.
- **Re-confirming (`true → true`):** no epoch change, so signatures stay valid. This matches scenario B06 (and E07 for unsubmitted signatures).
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

## Tests the implementation PR must bring (as proposed; see the evidence section for what was built)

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

## Decisions

The owner approved the implementation without answering the three open questions individually. The implementation applies this document's defaults. **They are the owner's to confirm or change at review;** each can be changed without touching the rest.

1. **An explicit "rotate" that bumps the epoch without a revocation: not added.**
   - Today the only way to bump the epoch is a removal (`setAttestor(…, false)`). Pausing an attestor and then resuming it is that removal followed by a re-add, so it already invalidates every older unsubmitted signature.
   - A rotate would invalidate them without the attestor ever being unauthorized, for example after an attestor's signing service leaked unsubmitted proofs. It would be one owner-only function that increments the generation. It is additive and can come later.
2. **EIP-712 domain version `"2"`: applied.**
   - The domain name stays `"GFLO XP Evidence"`. A v1 signature now fails in every combination: the old struct in the old domain, the new struct in the old domain, and the old struct in the new domain (E02).
3. **Who signs `GFLOEvidence`: the in-repository inventory.** These are all the code paths in this repository that produce `GFLOEvidence` signatures for `XPPolicyV03`. All of them are updated here.

   | Signer | How it signs | Updated |
   |---|---|---|
   | `tests-v02/sec-fixtures/xppolicy-v03.cjs` | off-chain EIP-712 (ethers `signTypedData`), domain v2, epoch from the policy getter | yes |
   | RT5B runners: `scripts/gflo-redteam5b1-…`, `5b2-…`, `5c-…`, `5d-…` (CI: `rt5b-signed-evidence.yml`) | sign the policy's own `proofDigest`; positional proof arrays | the epoch field added (`0n`): no runner removes an attestor |
   | `tests-redteam5b/pilot/run.mjs` (CI: activity pilot) | the same | yes (`0n`) |
   | `scripts/gflo-redteam5a-…`, `integration/octo-pie/scripts/rt6c-…` (not in CI) | the same | yes (`0n`) |
   | `contracts/experimental/GFLOSourceBoundAttestorV01.sol` (ERC-1271) | approves an exact `proofDigest`, whatever its struct | no change needed; its approvals must be made over the new digest |
   | `contracts/experimental/XPPolicyV04.sol`, `XPPolicyV05MultiSource.sol` | separate experimental policies with their own typehash | out of scope, not changed |

   **The owner must confirm that nothing outside this repository signs `GFLOEvidence`,** such as a keeper or bridge service, an operator script or a wallet tool. If anything does, it needs the new struct and domain before it can submit to a deployment of this version.

## Implementation and evidence

**The contract** (`contracts/XPPolicyV03.sol`):
- `Proof` gains `uint256 attestorEpoch`, and `PROOF_TYPEHASH` names it. `proofDigest` encodes it. The domain is `EIP712("GFLO XP Evidence", "2")`.
- `submit` checks `proof.attestorEpoch == attestorGeneration[proof.ruleId][attestor]` right after the allowlist check, and before the identity and signature checks. Otherwise it reverts with `StaleAttestorEpoch`. A stale proof therefore consumes no quota, event, evidence or nonce (E08).
- SEC-01 is unchanged: `setAttestor`, the submit-time snapshot and the `finalize` check are byte-for-byte as before.
- **Bytecode:** only `XPPolicyV03` changes among the 125 `tests-v02` artifacts (deployed size 9,034 → 9,122 bytes); the other 124 are identical to `main` `0d28471`.

**The scenarios** (`tests-v02/test/XPPolicyV03.sec02-epoch.cjs`, E01–E09), plus B11 and the release gate:

| ID | Scenario | Result |
|---|---|---|
| B11 | an unsubmitted pre-revocation signature, submitted after re-add | `StaleAttestorEpoch`; no XP or quota used (flipped from the old residual-risk assertion) |
| E01 | after remove and re-add, a proof signed for the new epoch | accepted, finalizes |
| E02 | a v1-format signature, in all three mixes of struct and domain | `InvalidProof`; the v2 proof is still accepted afterwards |
| E03 | a correctly signed proof with a future epoch | `StaleAttestorEpoch` |
| E04 | revoke and re-add on rule A; rule B's earlier signature | A: `StaleAttestorEpoch`; B: accepted and finalizes |
| E05 | an old signature with its epoch field rewritten to the current epoch (a key-holding wallet signs the policy's own `proofDigest`) | `InvalidProof`; the same signing method works for a current-epoch proof |
| E06 | `proofDigest` against an independent EIP-712 v2 encoding; the typehash; `eip712Domain()` | equal; version `"2"` |
| E07 | re-confirming (`true → true`) before submission | epoch unchanged; the earlier signature is accepted and finalizes |
| E08 | a stale-epoch rejection, then the same event, evidence and nonce re-signed for the current epoch | the rejection consumes nothing; the re-signed proof is accepted |
| E09 | a removed attestor, with epoch 0 or 1 | `InvalidAttestor` |
| gate | the release gate, unchanged | **passes** |

**The mutation gates** (`tests-v02/mutation/sec02-mutations.cjs`) use the same method as SEC-01's. Each edit must match exactly once, a compile failure is a harness error, and each scenario runs on its own and must fail with its expected message.

| Case | Mutation | Expected and observed |
|---|---|---|
| BASELINE | the epoch check removed from `submit`: the SEC-02 bug | the release gate, B11, E03, E04 and E08 **fail because the submit went through**; E01, E02, E05, E06, E07 and E09 pass |
| M1 | the epoch is not scoped by rule | killed by E04: rule B's signature is wrongly stale. The release gate still passes. |
| M2 | the epoch is left out of the signed digest | killed by E05: a rewritten old signature is accepted. Also killed by E06: the digest differs from the EIP-712 v2 hash. |
| M3 | the domain version stays `"1"` | killed by E06 (the digest) and E02 (the new struct signed in the old domain is accepted) |

The expectations were written before the first run. On that run, every scenario behaved as expected. The one miss was in the harness: the pattern for E06's message required 64 full hex digits, but chai shortens long strings with an ellipsis. The pattern was corrected to chai's format. No expected behaviour changed.

**Unchanged and still passing:**
- B01–B15 (with B11 flipped), and the SEC-01 mutation gates, which report "every case behaved as expected";
- the full `tests-v02` suite: **103 passing** (94 + 9);
- with solc 0.8.34 (RT5B's own compiler): the RT5B signed-EVM suites 5B/1 15/15, 5B/2 15/15, 5C 23/23 and 5D 22/22, the activity pilot 15/15, the RT5-19 self-test 63/63, and the RT5-19 mutation gate (3 killed, 0 survived);
- outside CI: RT5A 8/8, RT6C 8/8 executed, and the octo-pie RT6A compatibility test 6/6.
  - RT6C still reports its own open HIGH source-authenticity finding: an authorized attestor can attest an invented event. SEC-02 does not address it.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
