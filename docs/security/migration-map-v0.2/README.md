# Migration map v0.2 (#24 plan item 6): a dry run, revised after INDEP-REVIEW-01

**Status:** DRY RUN ONLY, in review. The map holds **no chain ID and no address**. It runs only on the local Hardhat network, from the deployment archive's bytecode. Nothing here deploys, signs or reads a real chain.

**Release decision:** Pilot OFF · Base Sepolia BLOCK · Production NO-GO.

**History:**
- **v0.1** ([../migration-map-v0.1/](../migration-map-v0.1/README.md), merged in #62) is kept unchanged. It is the baseline the independent review read at `03c2901`.
- **The independent review** INDEP-REVIEW-01 ([#63](https://github.com/elanmust-GFLOer/gflo-pie/issues/63)) found it **BLOCKED** for a real deployment, with six findings.
- **v0.2** fixes what can be fixed in the map and its runner, and names the rest.

## INDEP-REVIEW-01: what v0.2 does with each finding

| ID | Finding | Status in v0.2 |
|---|---|---|
| **IR-01** (HIGH) | The runner checked that an argument's value occurs in the deployed code's immutable set, not that it fills the right role. M13's `pie_` and `operatorGate_` could be swapped. | **Fixed.** Every deployment step lists named getters (`pie() == step:M01`, `operatorGate() == step:M04`, …) for every address it keeps. **MM8** swaps M13's arguments and is caught in the dry run. On v0.1 the same swap passed the dry run: every postcondition and invariant held, and only the agent end-to-end test failed, with an unnamed revert. |
| **IR-02** (HIGH) | The external instances were checked only by code, version and binding getters. Only the schema UID was read back. | **Partly fixed:** <ul><li>a full schema readback (UID, resolver, revocable, schema string), and the `Registered` event must come from the SchemaRegistry;</li><li>codehash pins for EAS and the SchemaRegistry;</li><li>ERC-1967 implementation codehash and owner pins for the two ERC-8004 proxies. **MM12** and **MM14** check these.</li></ul>**Still BLOCKED:** the pinned values must come from independent evidence for the real chain, as a per-chain manifest. That is an owner input; in this dry run they are read from the fixture instances. |
| **IR-03** (MEDIUM) | `gov` was whatever signer ran the map. The Registry opened at M11, before the stack was complete, and the resolvers started unpaused. | **Fixed in the map:** <ul><li>the signer must equal `OWNER_INPUT:govAddress` (**MM9**);</li><li>both resolvers and the publisher are paused right after deployment, and the resolvers before their schemas exist, so there is no window;</li><li>everything opens only in a final **enable phase** (M20–M23);</li><li>the **beforeEnable** invariants check the whole configuration while it is still paused, and the **final** invariants after (**MM10**, **MM11**, **MM13**).</li></ul>**Owner input:** the Safe's threshold, owners, modules and guard. |
| **IR-04** (HIGH) | The publisher's wiring, pause state and publish/unpublish path were not in the final state. | **Fixed for the map:** <ul><li>the publisher's getters (`reputation`, `agentXP`, `binding`, `owner`) and its pause in both phases;</li><li>the agent end-to-end test publishes a verified task to ERC-8004, revokes the grant, and unpublishes it.</li></ul>**Still BLOCKED:** whether the real ERC-8004 ReputationRegistry lets the publisher call `giveFeedback` (it is permissionless in the vendored 2.0.0) depends on the real instance (IR-02). |
| **IR-05** (HIGH) | The bridge: a dry run still leases; the `reported` flag is set before the POST; legacy pending grants are not finalized. | **Fixed in the bridge** (the follow-up PR to v0.2): <ul><li>a dry run leases nothing unless `dryRunLease` is set;</li><li>`reported` is true only after OctoPush accepted the report;</li><li>legacy pending grants are finalized.</li></ul>There are three new BridgeWorker cases, each failing on the earlier bridge; see the [SEC-04 README](../p0-sec04-eas-delegation/README.md). The map records the boundary: legacy handling holds only under the same EAS and bridge attester. |
| **IR-06** (MEDIUM) | The `migration-map` job and the dependency traps are pilots outside `security-release-gate`. | **The owner's decision.** It is unchanged here. |

**Also from the review (question 5):** an epoch match is not proof of signing time. This is now documented in the SEC-04 README as a known limit.

## The map: [`migration-map.json`](./migration-map.json) (`gflo-migration-map/v0.2`)

| Part | Content |
|---|---|
| `external` | **`gov`** with `expected: OWNER_INPUT:govAddress`.<br>**EAS and SchemaRegistry:** a codehash pin plus version and binding checks.<br>**ERC-8004 Identity and Reputation:** `proxy.implementationCodehash` and `proxy.owner` pins plus the version and binding checks. |
| `steps` | 30 steps; references only (`gov`, `ext:*`, `step:*`, `codehash:*`, `block:*`, `OWNER_INPUT:*`). |
| `invariants` | 22 **beforeEnable** and 7 **final**. An invariant may take arguments, such as `pathOf(OWNER_INPUT:humanRuleId)`. |
| `bridge` | The environment as references, the empty legacy list and its basis, `ruleMustEqual`, `attester` and `attesterMustEqual` (the bridge's attester address must be the human rule's attester), and the EAS/attester boundary. |
| `record` | `gflo-migration-record/v0.2`: adds the named getter values and the governance signer. |

### The steps

| Step | Action | Postcondition |
|---|---|---|
| M01–M05 | deploy Core, PathRuleRegistry, Registry, EffectiveTierGate, TierProgression | `verify-runtime` passes; immutables; **named getters** (e.g. Registry `pieCore`, `governance`; TierProgression `pie`, `canonicalXP`) |
| M06 | `M01.bindIgnition(M05)` | I01 |
| M07, **M07p** | deploy XPAttestationResolverV02; **pause it before its schema exists** | getters `pie`, `paths`, `owner`; I20 |
| M08 | register its schema (revocable) | UID equals `schemaUID()`; the event comes from the SchemaRegistry; the full record reads back |
| M09–M10 | Registry `proposePolicy(M07, verified codehash, gov)`, `activatePolicy()`; **the Registry stays paused** | I02–I04, I19 |
| M12a–d | the human rule (`OWNER_INPUT`) | I08–I13 |
| M13, M14, **M14p**, M15, M16 | binding, agent resolver (**paused**), `setXPResolver`, agent schema | getters (`identity`, `pie`, `operatorGate`, `binding`, `owner`); I06, I07, I21 |
| M17, M18, **M18p** | AgentTierGate; publisher (**paused**) | getters; I22 |
| M19a–c | the agent rule (`OWNER_INPUT`) | I14–I18 |
| **M20–M23** (`phase: enable`) | unpause the Registry, both resolvers and the publisher, **only after every beforeEnable invariant holds** | final I23–I29: all open; the active policy (address, codehash, owner) unchanged |

## How it runs

**`tests-v02/migration/run-map.cjs`, v0.2:**
- **`validateMap` adds:**
  - getter fragments;
  - phases: an `enable` step after a `setup` step is refused;
  - invariant timing and arguments;
  - the external pins and the bridge attester references.
- **`executeMap` adds:**
  - the governance pin;
  - the external codehash, implementation and owner checks;
  - the named getters after each deployment;
  - the full schema readback with the event emitter check;
  - the **beforeEnable** invariants before the first enable step, then the **final** invariants;
  - the bridge attester check.

**`tests-v02/test/MigrationMap.cjs`** (4 tests):
- **MAP-FORMAT** also checks that every deployment names its getters, that the enable phase is last, and that both invariant phases exist.
- **The inputs** read the external pins from the fixture instances. This is honest for a dry run, but on a real chain they must come from independent evidence.
- **MAP-E2E-AGENT** now also publishes and retracts the agent's verified task on ERC-8004.

## The mutation gate: `tests-v02/mutation/migration-mutations.cjs`

**The method is unchanged.** MM1–MM7 carry over from v0.1, with the new invariant IDs. **The expectations of MM8–MM14 were written before the first run.**

| Case | Mutation | Caught by |
|---|---|---|
| BASELINE | none | the dry run passes |
| MM1 | M07 before M01 | `unresolved reference step:M01` |
| MM2 | M08 removed | `invariant I05 failed: the schema of step:M07 is not registered` |
| MM3 | M09 with the Registry's codehash | `M09: proposePolicy reverted: PolicyCodeHashMismatch` |
| MM4 | legacy entry without `deployBlock` | `GFLO_XP_RESOLVER_LEGACY entries must be address:deployBlock` |
| MM5 | M06 removed | `invariant I01 failed: step:M01.ignition is 0x000…0, expected step:M05` |
| MM6 | an archived file changed | `archive integrity: contracts/PIECoreIgnitionV01.json differs from SHA256SUMS` |
| MM7 | the same, `SHA256SUMS` recomputed | `archive pin: … differs from the map's 151c660d…` |
| **MM8** | M13's core and tier-gate arguments swapped (IR-01) | `M13: pie() is 0x…, expected step:M01` |
| **MM9** | the governance pin names another account (IR-03) | `gov signer 0x… differs from OWNER_INPUT:humanAttester` |
| **MM10** | the Registry's enable step before M13 (IR-03) | `enable step M20 must come after every setup step` |
| **MM11** | the publisher's enable step removed (IR-04) | `invariant I26 failed: step:M18.paused is true, expected false` |
| **MM12** | the human schema registered non-revocable | `M08: the registered UID differs from the resolver's schemaUID` |
| **MM13** | the human resolver not paused before its schema (IR-03) | `invariant I20 failed: step:M07.paused is false, expected true` |
| **MM14** | the EAS codehash pin names the SchemaRegistry's (IR-02) | `external EAS: codehash 0x… differs from OWNER_INPUT:schemaRegistryCodehash` |

**First run (2026-12-09):** every case (15) behaved as expected, under solc 0.8.28 and under 0.8.34.

## CI

**The `migration-map` job** in `p0-security.yml` runs this map and its gate. It triggers on this folder, on v0.1's folder and on `tests-v02/**`. **It is still a pilot:** IR-06 is the owner's decision.

## What this does not establish

- **No real chain:** no chain ID, address, external instance, block or transaction.
- **The external pins** (codehashes, ERC-1967 implementations, owners) are read from fixtures here. Real values need independent evidence per chain. **BLOCKED until the owner provides that manifest.**
- **The Safe policy** behind `govAddress` (threshold, owners, modules, guard, nonce, recovery) is outside the map.
- **The real ERC-8004 ReputationRegistry's rules for `giveFeedback`** are unknown until its instance is pinned.
- **The bridge fixes (IR-05)** are tested locally against fixtures, not against a live OctoPush instance.
- **This is not the closing of #24 item 8.** Whether INDEP-REVIEW-01 plus these fixes is enough, or whether a further or a human review is needed, is the owner's decision.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
