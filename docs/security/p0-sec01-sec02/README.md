# P0 SEC-01 on XPPolicyV03, and the SEC-02 release gate

**Status:**
- **SEC-01:** fixed on `main` (#50).
- **SEC-02:** fixed in the contract on this branch, in review: the proof signs the attestor epoch (see [SEC-02-DESIGN.md](./SEC-02-DESIGN.md) and the [SEC-02 section](#sec-02-the-signed-attestor-epoch) below).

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
| ABI | two getters and one custom error added; events and the 7-field `grants()` getter are unchanged. (SEC-02 later changed `Proof`, the typehash and the EIP-712 domain; see below.) |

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
| B11 | an **unsubmitted** pre-revocation signature submitted after re-add | `StaleAttestorEpoch`, no XP or quota used. Until SEC-02 this scenario asserted the residual risk (still accepted). |
| B12 | reuse of an event, evidence or nonce | `Replay`, no quota refund |
| B13 | the `grants()` shape, the Registry's required shape, the new getters | unchanged, accepted, present |
| B14 | finalize while paused, then unpause, with a revoked attestor | `Paused`, then `AttestorAuthorizationInvalidated` |
| B15 | a proof expiring after submission but before the challenge ends | finalizes |

Results:
- The full `tests-v02` suite: **94 passing** with SEC-01 (the 79 existing tests plus these 15), **103 passing** with SEC-02 (plus E01–E09).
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

## SEC-02: the signed attestor epoch

SEC-01 protected **submitted** grants. SEC-02 protects signatures that were **made but not yet submitted**.
- **The fix:** the proof signs `attestorEpoch`, the attestor's current `attestorGeneration(ruleId, attestor)`.
- **The check:** `submit` rejects any other epoch with `StaleAttestorEpoch`.
- **The domain:** the EIP-712 domain is now version `"2"`.
- **Effect:** after any revocation, every signature made earlier is unusable, even if the attestor is re-added.

**This is a breaking change for signers.** [SEC-02-DESIGN.md](./SEC-02-DESIGN.md) holds:
- the design;
- the decisions on its three questions;
- the in-repository signer inventory;
- the E01–E09 scenarios (`tests-v02/test/XPPolicyV03.sec02-epoch.cjs`);
- the SEC-02 mutation gates and baseline reproduction (`tests-v02/mutation/sec02-mutations.cjs`).

## The SEC-02 release gate

`tests-v02/release-gate/XPPolicyV03.sec02-gate.cjs` asserts the **fixed** behaviour: a signature made before a revocation must be rejected after the attestor is re-authorized.
- It failed on `main` after #50, as intended.
- With SEC-02 it passes, **unchanged**.

`.github/workflows/p0-security.yml` runs three jobs on pull requests and on `main`:
- `sec01-regression`: install, compile, B01–B15, and the SEC-01 mutation gates;
- `sec02-epoch`: install, compile, E01–E09, and the SEC-02 mutation gates;
- `security-release-gate`: SEC-02. It needs both jobs above.

The release gate stays as a regression gate. **Never weaken it to get green.** A red run on `main` again reads as MISMATCH in the gflo-ea readiness gate `gate-p0-security-release`.

## Still open before any Base Sepolia or production action

| #24 plan item | State |
|---|---|
| 1. Authorization to edit and test | given by the owner for this PR (EA session, 2026-12-03) |
| 2. A clean, pinned baseline | done: `main` `28900a5`, blob `b974067` verified before patching |
| 3. B01/B02 baseline reproduction | done: the BASELINE mutation case |
| 4. Full regression and mutation under **both** toolchains (solc 0.8.28 **and 0.8.34**) | **done** ([toolchain-solc-0.8.34](../toolchain-solc-0.8.34/README.md)): the full `tests-v02` suite, the release gate and the SEC-01/02/03 mutation gates pass under both; CI job `solc-0834`. The security contracts compile to the same code under both compilers (metadata aside) |
| 5. Pin one authoritative deployment compiler configuration; archive standard JSON, ABI, storage layout, runtime bytecode and build provenance | **done** ([deployment-compiler-pin](../deployment-compiler-pin/README.md)): solc 0.8.34, decided by the owner on 2026-12-06; `deploy-archive/v1-solc-0.8.34/` for the 10-contract deployment set, checked in CI; post-deployment verification with immutables masked |
| 6. Migration and dependency mapping (Core, Registry, Gate, Ignition, token), the actual on-chain binding state | **map v0.2, dry run** ([migration-map-v0.2](../migration-map-v0.2/README.md); v0.1 revised after the independent review [#63](https://github.com/elanmust-GFLOer/gflo-pie/issues/63)): the order, arguments, wiring, codehash approval, schema registrations and bridge settings for the 10-contract set, run on the local EVM from the archive, with a mutation gate. Still no chain ID, address or deployment: the record is filled only by an authorized deployment |
| 7. SEC-02 design | **implemented** on this branch, in review ([SEC-02-DESIGN.md](./SEC-02-DESIGN.md)) |
| 8. Independent review and separate authorization before Base Sepolia or production | **open** |

**Follow-up finding, now SEC-03:** `XPAttestationResolverV01` (the EAS port), `XPAttestationResolverV02` and `AgentXPResolverV01` finalized PENDING grants with the same pattern. See [../p0-sec03-eas-resolvers/README.md](../p0-sec03-eas-resolvers/README.md).

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
