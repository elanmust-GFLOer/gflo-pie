# P0 SEC-04: attester epochs in the EAS schema, and a migration-safe bridge

**Status:** implemented on this branch, in review. Option A was decided by the owner on 2026-12-04. The bridge requirements come from the Notion `PIE-SEC04-D1` (2026-12-06).

**Release decision:** Base Sepolia BLOCK; Production BLOCK / NO-GO. These resolvers are pilots and are not deployed. Nothing here deploys, migrates, signs or touches a chain.

## The defect

SEC-03 made `finalize` reject grants whose attester lost authorization after the attestation was **accepted**. It did not cover attestations **signed but not yet submitted**. Scenario R14 asserted this residual risk:
1. An attester signs an EAS-delegated attestation, bound to its EAS nonce and a deadline.
2. The owner removes the attester, or drops its level, and later re-adds or restores it.
3. Anyone holding the signature submits it through `attestByDelegation`. It was accepted, and it paid out.

The resolver never sees the signature: EAS verifies it. SEC-02's fix for `XPPolicyV03`, which signs an epoch in its own EIP-712 struct, therefore had to move into the **schema data**.

## The change

### Contracts: `XPAttestationResolverV01`, `XPAttestationResolverV02`, `AgentXPResolverV01`

| Resolver | Schema (new) |
|---|---|
| V01, V02 | `bytes32 ruleId,bytes32 eventId,bytes32 evidenceDigest,uint256 ruleEpoch,uint256 levelEpoch` |
| Agent | `bytes32 ruleId,bytes32 eventId,bytes32 evidenceDigest,uint256 agentId,uint256 ruleEpoch,uint256 levelEpoch` |

`onAttest` runs the existing rule and attester checks, then calls `_checkAttesterEpochs`:
- **Wrong length:** the data must be exactly the schema's 5 words (6 for agents). Otherwise the attestation is rejected with `InvalidAttestation`. That covers the pre-SEC-04 3- or 4-word data and any appended words.
- **Stale epoch:** the attestation is rejected with `StaleAttesterEpoch` unless both of these hold:
  - `ruleEpoch` equals `attesterGeneration[ruleId][attester]`;
  - `levelEpoch` equals `attesterLevelGeneration[attester][the level the rule needs]`.
  - Both counters come from SEC-03 and only ever increase: on a removal, and on a level drop below threshold 1 or 2.

**What this changes:**
- **Schema UIDs:** the new schema strings give new schema UIDs; the UID also depends on the resolver address. An attestation under the old schema string is rejected with the existing `WrongSchema` (D06).
- **Signers:** an honest attester reads both epochs from the public getters just before signing. A signature made before a removal or a level drop can never be used afterwards: the epochs only grow, so a re-add or a restore gives a higher one.
- **Unchanged:** the `Grant` struct, the `grants()` getter and the SEC-03 `finalize`.

**Bytecode:** compared with `main` `860da46`, exactly these three of the 125 `tests-v02` artifacts change.

| Contract | Deployed size before → after (bytes) |
|---|---|
| `XPAttestationResolverV01` | 9,776 → 10,104 |
| `XPAttestationResolverV02` | 10,147 → 10,475 |
| `AgentXPResolverV01` | 11,635 → 11,972 |

### The bridge: `bridge/octopush-bridge.cjs`, `bridge/abi.cjs`, `bridge/run.cjs`

The bridge attests **directly** (`eas.attest`), not through delegation, but its data format changes. The Notion `PIE-SEC04-D1` asks for two migration properties.

| Requirement | What the bridge does |
|---|---|
| **Epochs in the data** | Before each attestation it reads the two epochs for the rule and the bridge's own address, and encodes the new format. If the simulation reports `StaleAttesterEpoch` (the epoch changed between the read and the send), that is **transient**: the event is retried, never reported as rejected. |
| **D1-1: no second credit for the same review** | The optional `legacy` list (`[{ resolver, schemaUID, deployBlock }]`, with `deployBlock` required; in production `GFLO_XP_RESOLVER_LEGACY`, comma-separated `address:deployBlock` pairs) names earlier resolver deployments. A review whose `eventId` is used on the current deployment **or on any earlier one** is never attested again. The bridge reports the existing attestation if it is its own, and rejects the event with `event_already_used` otherwise. |
| **D1-2: earlier evidence stays revocable** | A revocation uses the attestation's **own** schema (`att.schema`), because EAS only revokes under the matching schema. It does so only if that schema is the current one or an earlier one. An attestation under an unknown schema is never revoked by this bridge; the outcome is `skipped` / `unknown_schema`. |
| **Crash recovery** | `findOwnAttestation` searches every known schema and reads the `eventId` from the second word, which every schema version has. Both history lookups (recovery, and earlier revocations) start at the **earliest** `deployBlock` of the current and the legacy deployments. An earlier deployment's attestations are therefore found even when `GFLO_DEPLOY_BLOCK` is the new resolver's block. This came from the Codex review on #55; before the fix, such an event was falsely rejected as `event_already_used`. |

**Unchanged:**
- the OctoPush event format (`OctoPushReviewEvent`), as D1 asks;
- the issuer-signature check;
- the tier check.

**Changed after INDEP-REVIEW-01 IR-05 ([#63](https://github.com/elanmust-GFLOer/gflo-pie/issues/63)):**

| Behaviour | Before | Now |
|---|---|---|
| **Dry run** | It leased events and revocations (POSTs), which hid them from the live bridge until the lease expired | It leases nothing by default; only the finalize step is simulated. `dryRunLease: true` (`BRIDGE_DRY_RUN_LEASE=1`) asks for the preview, with a logged warning |
| **`reported`** | Set to `true` before the result POST, even if it failed | `true` only when OctoPush accepted the report (HTTP < 400); a lost report is `false` and is re-reported after the lease expires |
| **Finalization** | Only the current resolver's pending grants | The current resolver's and every legacy resolver's pending grants by this bridge, each from its own `deployBlock` |

**Boundary:** the legacy handling (no second credit, revocation, recovery, finalization) holds only under **the same EAS instance and the same bridge attester address**. An earlier resolver on another EAS, or attested by another address, needs its own cutover plan.

## Tests

**Every EAS encoder now carries the epochs:**
- the fixtures `tests-v02/fixtures/eas-epochs.cjs`, `agent-stack.cjs` and `sec-fixtures/eas-resolvers.cjs`;
- `XPAttestationResolverV01.eas.cjs`, `PathsProgression.cjs` and `BridgeWorker.cjs`.

The helper `eas-epochs.cjs` is written separately from the bridge's own implementation, so the tests check the bridge rather than reuse it.

**R14** (`EASResolvers.sec03-regression.cjs`) **is flipped:** the pre-removal delegated attestation is now rejected with `StaleAttesterEpoch`, with no XP or quota used.

### `tests-v02/test/EASResolvers.sec04-epoch.cjs`

**D01–D09, run against V01 and against V02:**

| ID | Scenario | Result |
|---|---|---|
| D01 | after remove and re-add, a delegated attestation signed for the new epoch | accepted, finalizes |
| D02 | a correctly signed future `ruleEpoch` | `StaleAttesterEpoch` |
| D03 | a correctly signed future `levelEpoch` | `StaleAttesterEpoch` |
| D04 | rules A and B; remove and re-add on A; both signatures made before | A `StaleAttesterEpoch`; B accepted. The reverted call consumed no EAS nonce. |
| D05 | level 2 → 1 → 2 | a high-trust attestation prepared before is stale; a standard one is accepted |
| D06 | pre-SEC-04 3-word data; 6-word data; the old schema registered against the resolver | `InvalidAttestation`, `InvalidAttestation`, `WrongSchema` |
| D07 | a stale rejection, then the same event and evidence with the current epochs | nothing is consumed; then accepted |
| D08 | a removed attester, with any epochs | `InvalidAttester` |
| D09 | the direct path: data prepared before a remove and re-add | `StaleAttesterEpoch` |

**G01–G04, run against `AgentXPResolverV01`:**

| ID | Scenario | Result |
|---|---|---|
| G01 | data prepared before a remove and re-add, then the current epochs | stale, then accepted |
| G02 | a future `levelEpoch` | stale |
| G03 | the pre-SEC-04 4-word data | `InvalidAttestation` |
| G04 | a high-trust attestation prepared before a level drop and restore | stale |

### Bridge (`tests-v02/test/BridgeWorker.cjs`, five new cases)

1. The attestation carries the bridge's current epochs, `[0, 0]`. After the bridge is removed and re-added, it attests under `[1, 0]`.
2. An epoch race gives `retry_later`, with no report. The next tick attests. The race is simulated with a resolver view that returns the old epoch.
3. **D1-1:** a review attested on an earlier deployment, with its report lost.
   - Without `legacy` configured, a dry run shows the new resolver would credit it again (`would_attest`). This is the risk.
   - With `legacy` configured, the bridge reports the existing attestation, which is under the earlier schema, and attests nothing new. The new resolver's `usedEvents` stays false.
4. **D1-2:**
   - Without `legacy` configured, a deleted source's attestation under the earlier schema is `skipped` / `unknown_schema`, and stays PENDING.
   - With `legacy` configured, it is revoked with its own schema; the grant on the earlier resolver is REVOKED.

5. **Codex review on #55:** an attestation made on an earlier deployment, with its report lost, is recovered (not rejected) when the current `deployBlock` lies after it. A legacy entry without its `deployBlock` is refused. Against the code before the fix, this case fails with `rejected`; with the fix it passes.

**Limitation:** the "earlier" resolver in these tests is a second deployment of the current code, because the pre-SEC-04 code is no longer buildable from this tree. The mechanism under test (another deployment, another schema UID, its `usedEvents`, revocation under its schema) is the same.

## Mutation gates and baseline reproductions (`tests-v02/mutation/sec04-mutations.cjs`)

The method of SEC-01/02/03:
- every edit names its file and must match exactly once;
- a compile failure is a harness error, never a kill;
- each scenario runs on its own and must fail with its expected message.

The expectations were written before the first run, and **every case behaved as expected on that first run**.

| Case | Mutation | Expected and observed |
|---|---|---|
| BASELINE-V01 | V01 without the epoch check: the original bug | R14, D02, D03, D04, D05, D06, D07 and D09 fail because the attestation went through; D01 and D08 pass |
| BASELINE-V02 | the same for V02 | the same |
| BASELINE-AGENT | the agent resolver without the epoch check | G01–G04 fail because the attestation went through |
| M1 | V01 skips the `ruleEpoch` comparison | killed by R14, D02, D04, D07 and D09; D01, D03, D05 and D08 still pass |
| M2 | V01 skips the `levelEpoch` comparison | killed by D03 and D05; R14, D02, D04 and D09 still pass |
| M3 | V01 compares the `levelEpoch` at level 1, not at the level the rule needs | killed by D05; D01 and D03 still pass |
| M4 | V01 omits the exact-length check | killed by D06: the 3-word data now fails inside `abi.decode`, "reverted without a reason", instead of `InvalidAttestation`. D01 and D02 still pass. |
| M5 | the agent skips the `ruleEpoch` comparison | killed by G01; G02 and G04 still pass |
| M6 | the agent skips the `levelEpoch` comparison | killed by G02 and G04; G01 still passes |

**Both compilers:** CI runs SEC-04 under 0.8.28 (job `sec04-delegation`) and 0.8.34 (the SEC-04 gate in job `solc-0834`). The local results under both are recorded in the PR.

## Known limit: an epoch match is not proof of signing time

From the independent review INDEP-REVIEW-01 ([#63](https://github.com/elanmust-GFLOer/gflo-pie/issues/63), question 5); this is a note, not a code change.

**The epochs bind a signature to an authorization generation, not to a time.** An attester can sign delegated data for a **future** epoch, for example `ruleEpoch + 1`. That signature is rejected now, but it becomes valid if the attester is removed and re-added later, as long as its EAS nonce and deadline still allow it.

**The mitigations are operational:**
- **Short deadlines** on delegated signatures.
- **Never re-adding an attester whose key may be compromised.** Add a new attester address instead; a fresh address starts with no pre-signed data.
- **A fresh EAS nonce** after a re-add, when the attester is a contract (ERC-1271) whose internal signer rotated.

**The Solidity epochs do not follow an ERC-1271 signer's internal policy.** If the attester address stays the same while its internal signer changes, the epochs do not change.

## Migration: what this PR does **not** do

These are operator steps, each for its own authorization. **Base Sepolia BLOCK and production NO-GO still apply.**
1. **Deploy** the new resolvers. Their schema UIDs are new. Register the schemas, configure the rules, levels and attesters, and approve the codehash in `TrustedXPSourceRegistryV02`.
2. **Run the bridge with `GFLO_XP_RESOLVER_LEGACY`** set to the earlier resolver(s) as `address:deployBlock` pairs. Then no review is credited twice, earlier evidence stays revocable, and recovery searches their history.
3. **Pending grants on an earlier resolver** are finalized by the bridge once it lists that resolver in `GFLO_XP_RESOLVER_LEGACY` (IR-05). Grants attested there by another address, or on another EAS, are outside the bridge and need their own plan.
4. **Let old delegated signatures expire.** Under the new resolvers they are rejected anyway, because of the length and schema.
5. **Update external signers,** if any exist, to the new data format. This is the open external-signer inventory from SEC-02 and SEC-03.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
