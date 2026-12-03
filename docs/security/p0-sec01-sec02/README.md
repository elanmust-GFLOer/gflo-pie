# P0 SEC-01 on XPPolicyV03, and the SEC-02 release gate

**Status:**
- **SEC-01:** fixed in the contract on this branch. This is a DRAFT for review.
- **SEC-02:** OPEN. The fix is a proposal in [SEC-02-DESIGN.md](./SEC-02-DESIGN.md); no code yet.

**Release decision:** Base Sepolia BLOCK; Production BLOCK / NO-GO. Nothing here deploys, signs or touches a chain.

This change supersedes the staging PR #24 on `main`, which it leaves untouched. #24 ran the SEC-01 patch ephemerally against a pinned old tree. Here, the same patch is applied to the real contract on current `main`, and tested in the existing `tests-v02` Hardhat suite.

## The defect (SEC-01) and the change

`XPPolicyV03.finalize` turned a PENDING grant VALID after the challenge period without checking that its attestor was still authorized for the rule. A grant submitted before an attestor's removal therefore still paid out XP after the removal. It also did so if the attestor was removed and re-added.

**The fix: a per-(ruleId, attestor) authorization generation.** The patch is #24's `GFLO-SEC01-pending-generation.patch`, byte-identical (sha256 `d4478cb9…20a2`), applied to `contracts/XPPolicyV03.sol`. On `main` that file is still blob `b974067`, the #24 baseline; it becomes `9307e7d`.

| Where | Change |
|---|---|
| state | `attestorGeneration[ruleId][attestor]` and `grantAttestorGeneration[claimId]` (both public) |
| `setAttestor` | a real `true → false` change increments the generation once. A repeated `true` is a no-op, and the generation can never roll back. |
| `submit` | snapshots the generation into the grant |
| `finalize` | `AttestorAuthorizationInvalidated` unless the attestor is still allowed **and** the generation is unchanged since submission |
| ABI | two getters and one custom error added; `Proof`, the typehash, events and the 7-field `grants()` getter are unchanged |

**Bytecode:**
- `XPPolicyV03`'s bytecode changes, as expected.
- All other 124 artifacts are byte-identical to `main`.
- `TrustedXPSourceRegistryV02` accepts a fresh deployment under its new codehash; scenario B13 checks this.

## Tests: B01–B15 (`tests-v02/test/XPPolicyV03.sec01-regression.cjs`)

These are #24's regression plan, all 15 scenarios. #24 implemented 7. Each scenario starts from a clean fixture, and the fixture is shared with the release gate (`tests-v02/sec-fixtures/xppolicy-v03.cjs`).

| ID | Scenario | After the patch |
|---|---|---|
| B01 | pending grant, attestor removed, mature, finalize | `AttestorAuthorizationInvalidated`, no XP |
| B02 | remove, then re-add | the same invalidation |
| B03 | no removal, finalize exactly at the deadline | succeeds once, then `BadGrantStatus` |
| B04 | one second early | `TooEarly` |
| B05 | the same attestor on rules A and B, revoke only A | A invalid, B succeeds |
| B06 | `setAttestor(true)` repeated while pending | generation unchanged, succeeds |
| B07 | attestor A revoked, B allowed on the same rule | A invalid, B succeeds |
| B08 | after remove and re-add, a fresh proof | the new grant succeeds, the old one is invalid |
| B09 | owner revokes a pending grant while paused | succeeds, no XP change |
| B10 | a VALID grant, then attestor removal, then an explicit revoke | no cascade; revoke subtracts XP once |
| B11 | an **unsubmitted** pre-revocation signature submitted after re-add | **still accepted**: the residual SEC-02 risk, asserted as it is today |
| B12 | reuse of an event, evidence or nonce | `Replay`, no quota refund |
| B13 | the `grants()` shape, the Registry's required shape, the new getters | unchanged, accepted, present |
| B14 | finalize while paused, then unpause, with a revoked attestor | `Paused`, then `AttestorAuthorizationInvalidated` |
| B15 | a proof expiring after submission but before the challenge ends | finalizes |

Results:
- The full `tests-v02` suite: **94 passing**, the 79 existing tests plus these 15.
- `pie-v02-tests` and `pr14-dependency-audit` run them too.

## Mutation gates and baseline reproduction (`tests-v02/mutation/sec01-mutations.cjs`)

For each case, the script does the following:
1. It edits fresh sources; every edit must match exactly once.
2. It compiles. A compile failure is a harness error, never a kill.
3. It runs the named scenarios one at a time. A scenario counts as failed only on its own assertion, with the expected message.

| Case | Mutation | Expected and observed |
|---|---|---|
| BASELINE | the SEC-01 behaviour removed: the original bug | B01, B02, B05, B07, B08 and B14 **fail because finalize went through**. B03, B04, B09, B10, B12 and B15 pass. |
| M1 | finalize skips the generation comparison | killed by B02 and B08; B01, B05, B07 and B14 still pass |
| M2 | the generation is not scoped by rule | killed by B05 (rule B wrongly invalidated) and by B02 (it reads the per-rule generation) |
| M3 | finalize omits the current allowlist check | **equivalent mutant**, documented: every `true → false` change bumps the generation, so the generation check alone rejects the same grants. The allowlist check stays as defence in depth. |

## The SEC-02 release gate

`tests-v02/release-gate/XPPolicyV03.sec02-gate.cjs` asserts the **fixed** behaviour: a signature made before a revocation must be rejected after the attestor is re-authorized. Today it fails, and so does B11's mirror image.

`.github/workflows/p0-security.yml` runs two jobs on pull requests and on `main`:
- `sec01-regression`: install, compile, B01–B15, and the mutation gates;
- `security-release-gate`: SEC-02.

**This workflow is therefore red on `main` until SEC-02 is fixed. That is the gate, by design.** The gflo-ea readiness gate `gate-p0-security-release` will read that red run as MISMATCH. Today it reads MISMATCH because there is no run at all.

## Still open before any Base Sepolia or production action

| #24 plan item | State |
|---|---|
| 1. Authorization to edit and test | given by the owner for this PR (EA session, 2026-12-03) |
| 2. A clean, pinned baseline | done: `main` `28900a5`, blob `b974067` verified before patching |
| 3. B01/B02 baseline reproduction | done: the BASELINE mutation case |
| 4. Full regression and mutation under **both** toolchains (solc 0.8.28 **and 0.8.34**) | 0.8.28 only, the lockfile-bound compiler; **0.8.34 not run** |
| 5. Pin one authoritative deployment compiler configuration; archive standard JSON, ABI, storage layout, runtime bytecode and build provenance | **open** |
| 6. Migration and dependency mapping (Core, Registry, Gate, Ignition, token), the actual on-chain binding state | **open**: no deployment exists from this change |
| 7. SEC-02 design | **proposed** ([SEC-02-DESIGN.md](./SEC-02-DESIGN.md)), not implemented |
| 8. Independent review and separate authorization before Base Sepolia or production | **open** |

**Follow-up finding, not changed or tested here:** `XPAttestationResolverV01`, the EAS port of these rules, finalizes PENDING grants with the same pattern. It does not re-check the attester's rule authorization at finalize. It needs its own assessment.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
