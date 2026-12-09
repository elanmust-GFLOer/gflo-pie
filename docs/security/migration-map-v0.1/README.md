# Migration map v0.1 (#24 plan item 6): a dry run

> **Superseded by [v0.2](../migration-map-v0.2/README.md)** after the independent review INDEP-REVIEW-01 ([#63](https://github.com/elanmust-GFLOer/gflo-pie/issues/63)). This version is kept unchanged as the reviewed baseline (`03c2901`); the tests and the mutation gate now run v0.2.

**Status:** DRY RUN ONLY, in review. The map holds **no chain ID and no address**. It runs only on the local Hardhat network, from the deployment archive's bytecode. Nothing here deploys, signs or reads a real chain.

**Release decision:** Pilot OFF · Base Sepolia BLOCK · Production NO-GO.

## Why

The read-only evidence review **RO-02** ([gflo-pie #60](https://github.com/elanmust-GFLOer/gflo-pie/issues/60)) marked #24 plan item 6 **BLOCKED**: no authoritative, checkable map tied together the deployment order, the constructor arguments, the codehashes, the schema UIDs, the authorities and the bridge settings.

**RO-03** ([#61](https://github.com/elanmust-GFLOer/gflo-pie/issues/61)) found no deployed EAS resolver at the dated pilot checkpoints (2026-11-06, 2026-12-04, 2026-12-06). So the bridge's legacy list is **empty within that scope**. That is scope-limited evidence, not proof that no earlier instance exists.

**This map is the missing piece in checkable form:**
- `test/MigrationMap.cjs` executes it step by step and checks every postcondition and final-state invariant;
- a mutation gate shows that typical mistakes are caught.

## The map: [`migration-map.json`](./migration-map.json) (`gflo-migration-map/v0.1`)

| Part | Content |
|---|---|
| `archive` | `deploy-archive/v1-solc-0.8.34`, pinned by the sha256 of its `SHA256SUMS` (`151c660d…`); solc 0.8.34, optimizer 200, cancun |
| `network` | `chainId: OWNER_INPUT`; no addresses in v0.1 |
| `external` | `gov` (the governance Safe), `EAS`, `SchemaRegistry`, `ERC8004Identity` and `ERC8004Reputation`, each with checks: code exists; EAS and SchemaRegistry report version 1.4.0; EAS uses this SchemaRegistry; ERC-8004 Identity 2.0.0; Reputation bound to that Identity |
| `steps` | M01–M19c below. Arguments are references only: `gov`, `ext:*`, `step:Mxx`, `codehash:Mxx`, `OWNER_INPUT:*` |
| `invariants` | I01–I16: the final state that must hold |
| `bridge` | the bridge's environment as references; the empty legacy list and its basis; what is never in the map (RPC URL, the attester key) |
| `gates` | #24 item 8 (independent review), separate owner authorization, the release decision |
| `record` | what an authorized deployment fills in: addresses, tx hashes, blocks, verified codehashes, immutables, schema UIDs, invariant results, bridge environment |

### The steps

The order is the one `test/DeployArchive.cjs` deploys and verifies. The wiring is the one the agent-stack fixture uses.

| Step | Action | Postcondition |
|---|---|---|
| M01–M05 | deploy `PIECoreIgnitionV01(gov)`, `PathRuleRegistryV01(gov)`, `TrustedXPSourceRegistryV02(M01, gov)`, `EffectiveTierGateV01(M01, M03)`, `TierProgressionV01(M01, M03)` | every deployed contract: `verify-runtime` accepts the code, and the listed arguments are among its immutables |
| M06 | `M01.bindIgnition(M05)`, one-shot, from the binding authority (gov) | I01: `M01.ignition() == M05` |
| M07 | deploy `XPAttestationResolverV02(EAS, M01, M02, gov)` | immutables: EAS, M01, M02 |
| M08 | register M07's schema in the SchemaRegistry (revocable) | the registered UID equals `M07.schemaUID()`; I05 |
| M09–M11 | `M03.proposePolicy(M07, codehash(M07), gov)`, `activatePolicy()`, `setPaused(false)` | the codehash is the **verified runtime codehash of the deployed M07**; I02–I04 |
| M12a–d | human rule: `assignRule`, `registerRule`, `setAttesterLevel`, `setRuleAttester` | the values are `OWNER_INPUT` |
| M13–M18 | `AgentBindingRegistryV01(Identity, M01, M04, gov)`, `AgentXPResolverV01(EAS, M13, gov)`, `M13.setXPResolver(M14)`, the agent schema, `AgentTierGateV01(M13, M14, M04)`, `GFLOReputationPublisherV01(Reputation, M14, gov)` | I06, I07, ownership I11–I14 |
| M19a–c | agent rule: `registerRule`, `setAttesterLevel`, `setRuleAttester` | the values are `OWNER_INPUT` |

`gov` is passed to every constructor and sends every call, so the deploying key needs no authority. **No ownership transfer step is needed.**

### The bridge

The map gives the bridge's environment as references:
- `GFLO_EAS`, `GFLO_XP_RESOLVER` (M07), `GFLO_PIE_CORE`, `GFLO_EFFECTIVE_TIER_GATE`;
- `GFLO_DEPLOY_BLOCK` (M07's block);
- `GFLO_RULE_NAME`. Its keccak256 must equal the human rule ID (a runner check);
- `GFLO_XP_RESOLVER_LEGACY = ""`.

**The legacy list** is the one field where an address may appear. If an earlier resolver instance is found, it goes there as `address:deployBlock`, checked by the same rule as `bridge/run.cjs`.

**Never in the map:** `GFLO_RPC_URL`, `BRIDGE_ATTESTER_KEY` (a secret), `OCTOPUSH_ISSUER_ADDRESS` and `OCTOPUSH_BRIDGE_URL`. The bridge attester must be the human rule's attester from M12c–d.

## How it runs

**`tests-v02/migration/run-map.cjs`:**
- **`validateMap`:**
  - every reference resolves to an earlier step, a declared external or a named `OWNER_INPUT`;
  - each of the 10 archived contracts is deployed exactly once;
  - no literal address appears outside the legacy list;
  - the bridge settings parse.
- **`checkArchive`:** the `SHA256SUMS` matches the map's pin, and every archived file matches `SHA256SUMS`.
- **`executeMap`:**
  - checks the externals;
  - deploys from the **archived bytecode** (`archive/deploy-archived.cjs`, shared with `DeployArchive.cjs`);
  - verifies each deployment with `archive/verify-runtime.cjs`;
  - sends each call from `gov`, decoding a revert with the archived ABI;
  - registers the schemas;
  - checks every invariant;
  - returns the filled record.

**`tests-v02/test/MigrationMap.cjs`** (4 tests). The externals come from the agent-stack fixture: real EAS 1.9.0 and the official ERC-8004 registries.

| Test | Checks |
|---|---|
| MAP-FORMAT | the map validates; no address; each archived contract deployed once, in the DeployArchive order; empty legacy list |
| MAP-DRY-RUN | the whole map runs; every postcondition and invariant holds; the record is written to `tests-v02/evidence/migration/record.json` (gitignored) |
| MAP-E2E-HUMAN | on the deployed system: a stale-epoch attestation is `StaleAttesterEpoch`; a current one finalizes after the challenge period, and the Registry's `totalXP` grows by exactly the rule's effective amount |
| MAP-E2E-AGENT | a bound ERC-8004 agent: stale epoch rejected; current attestation finalized; `totalAgentXP` equals the rule amount |

**The `OWNER_INPUT` values** are synthetic: two rules of 100 XP, level-1 attesters, path 2.

**The run passes under both toolchains** (solc 0.8.28 and 0.8.34). The map deploys the archived bytecode either way; only the external fixtures come from the Hardhat build.

## The mutation gate: `tests-v02/mutation/migration-mutations.cjs`

**The method:**
- each case mutates a temporary copy of the map, or of the archive, with every edit matching exactly once;
- it runs `MAP-DRY-RUN` against that copy alone;
- it counts as caught only with the expected message;
- the committed map and archive are never touched;
- **the expectations were written before the first run.**

| Case | Mutation | Expected, and observed |
|---|---|---|
| BASELINE | none | MAP-DRY-RUN passes |
| MM1 | M07 moved before M01 | `unresolved reference step:M01` |
| MM2 | M08 (human schema registration) removed | `invariant I05 failed: the schema of step:M07 is not registered` |
| MM3 | M09 proposes the Registry's own codehash | `M09: proposePolicy reverted: PolicyCodeHashMismatch` |
| MM4 | a legacy entry without `deployBlock` | `GFLO_XP_RESOLVER_LEGACY entries must be address:deployBlock` |
| MM5 | M06 (`bindIgnition`) removed | `invariant I01 failed: step:M01.ignition is 0x000…0, expected step:M05` |
| MM6 | one archived file changed, `SHA256SUMS` kept | `archive integrity: contracts/PIECoreIgnitionV01.json differs from SHA256SUMS` |
| MM7 | the same, with `SHA256SUMS` recomputed | `archive pin: SHA256SUMS sha256 … differs from the map's 151c660d…` |

**First run (2026-12-09):** every case behaved as expected under solc 0.8.28 and under 0.8.34.
- **MM5 differs from the plan's wording:** the plan said "a tier promotion fails". It is caught by the final-state invariant I01 instead; that was fixed before the first run, because it is deterministic and needs no 30-day qualification.

## CI

**The `migration-map` job** in `p0-security.yml`:
- the locked installs; the solc 0.8.34 build; `test/MigrationMap.cjs`; the mutation gate;
- it triggers on this folder and on `tests-v02/**`.

**It is a pilot:** `security-release-gate` does not need it, and promoting it is the owner's decision.

**Note:** the four map tests are part of the full `tests-v02` suite, so they also run in the `solc-0834` job, which the release gate needs.

## What this does not establish

- **No real chain:** no chain ID, address, external instance, block or transaction. The record exists only for the local run.
- **The external instances are fixtures.** The real EAS, SchemaRegistry and ERC-8004 instances must pass the same checks at deployment.
- **The empty legacy list is scope-limited** (RO-03). The wider history is UNKNOWN.
- **The `OWNER_INPUT` values** (rules, amounts, attesters, path) are owner decisions; the dry run's values are synthetic.
- **Not an independent review** (#24 item 8). No owner authorization for any Base Sepolia or production action is implied.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
