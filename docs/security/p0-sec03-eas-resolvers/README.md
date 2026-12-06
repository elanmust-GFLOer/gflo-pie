# P0 SEC-03: the SEC-01 pattern on the EAS resolvers

**Status:**
- **SEC-03:** fixed on this branch, in review. It covers `XPAttestationResolverV01`, `XPAttestationResolverV02` and `AgentXPResolverV01`.
- **SEC-04:** the EAS-delegation analogue of SEC-02. The owner chose option A on 2026-12-04 (epoch fields in the schema). **It is implemented on the next branch, in review:** see [../p0-sec04-eas-delegation/README.md](../p0-sec04-eas-delegation/README.md).

**Release decision:** Base Sepolia BLOCK; Production BLOCK / NO-GO. These resolvers are pilots and are not deployed. Nothing here deploys, signs or touches a chain.

## The defect

SEC-01 fixed `XPPolicyV03`. Its `finalize` turned a PENDING grant VALID without re-checking that the attestor was still authorized. A search for the same pattern found three more contracts. In each, `finalize` checked only the grant's status and deadline:

| Contract | Not re-checked at finalize |
|---|---|
| `XPAttestationResolverV01` (the EAS port of the XPPolicyV03 rules) | the rule allowlist (`ruleAttesters`) and the trust level (`attesterLevels`) |
| `XPAttestationResolverV02` (V01 plus the Paths) | the same |
| `AgentXPResolverV01` (the agent resolver) | the same, plus the agent's binding (`isActive` and the binding epoch) |

**The consequence:** an attestation accepted before the owner removed or downgraded its attester still paid XP after the challenge period. It also did so if the attester was removed and re-added, or downgraded and restored.
- `XPPolicyV04` and `XPPolicyV05MultiSource` (experimental) already re-check at finalize.

## The change

The fix follows SEC-01's structure. **The `Grant` struct and the `grants()` getter are unchanged,** so the Registry, the tier gates, the keeper and the BridgeWorker read the same ABI.

| Where | Change |
|---|---|
| state | `attesterGeneration[ruleId][attester]` and `attesterLevelGeneration[attester][threshold]`, plus the snapshots `grantAttesterGeneration[uid]` and `grantLevelGeneration[uid]` (all public) |
| `setRuleAttester` | a real `true → false` change increments `attesterGeneration` once. A repeated `true` is a no-op. |
| `setAttesterLevel` | a drop below threshold 1 (standard) or threshold 2 (high trust) increments that threshold's generation. A 2 → 1 drop therefore invalidates only grants that needed level 2. Raising or re-confirming a level changes nothing. |
| `onAttest` | snapshots the rule-attester generation and the generation of the level the rule needs |
| `finalize` | reverts with `AttesterAuthorizationInvalidated` unless all of these hold: the attester is still allowed, its level still suffices, and both generations are unchanged since the attestation |
| `finalize` (agents only) | reverts with `AgentBindingInvalidated` unless `binding.isActive(agentId)` holds and the binding's current epoch equals the grant's |
| ABI | getters, two custom errors (one more for agents) and private helpers added. No event, struct or existing function changed. |

**Bytecode:** compared with `main` `fc46197`, exactly three of the 125 `tests-v02` artifacts change; the other 122 are byte-identical. All three stay well under the 24,576-byte limit.

| Contract | Deployed size before → after (bytes) |
|---|---|
| `XPAttestationResolverV01` | 8,770 → 9,776 |
| `XPAttestationResolverV02` | 9,141 → 10,147 |
| `AgentXPResolverV01` | 10,298 → 11,635 |

The required level is `rules[ruleId].amount >= HIGH_TRUST_FROM ? 2 : 1`, exactly as `onAttest` checks it. V02 also checks the base amount, before the Path bonus. Rule amounts cannot change after registration.

**The agent binding check runs at finalize time.**
- **While an agent is suspended, or its operator is struck out,** `finalize` reverts and the grant stays PENDING. It can finalize once the agent is active again (A02).
- **A re-bound agent has a new epoch,** so its earlier grants can never finalize (A03).
- **Reads already failed closed:** `totalAgentXP` returns 0 for an inactive agent, and it reads only the current epoch.
- **The owner decided, on 2026-12-04, to keep this finalize-time semantics.** A suspension does not permanently invalidate the agent's pending grants, and `governanceRevoke` can still remove any grant. `AgentBindingRegistryV01` stays unchanged.

**The keeper** (`keeper/agent-keeper.cjs`) is unchanged. It simulates every step with `staticCall` first, so an invalidated grant's finalize is skipped and recorded, not sent. The keeper still retries it on later ticks; a status filter can come later.

## Tests

`tests-v02/test/EASResolvers.sec03-regression.cjs` uses the real EAS 1.9.0 contracts. The shared fixture is `tests-v02/sec-fixtures/eas-resolvers.cjs`; the agents use `tests-v02/fixtures/agent-stack.cjs`.

**R01–R14, run against V01 and against V02:**

| ID | Scenario | Result |
|---|---|---|
| R01 | pending grant, attester removed, mature, finalize | `AttesterAuthorizationInvalidated`, no XP |
| R02 | removed, then re-added | the same invalidation; the rule-attester generation is 1, the snapshot 0 |
| R03 | no change | finalizes once at the deadline, then `BadGrantStatus` |
| R04 | the same attester on rules A and B; removed from A only | A invalid, B finalizes |
| R05 | attester A removed; attester B on the same rule | A invalid, B finalizes |
| R06 | `true → true` and a repeated level | no generation changes; finalizes |
| R07 | high-trust grant; level 2 → 1, then back to 2 | invalidated |
| R08 | standard grant; level 2 → 1 | still finalizes; the level-1 generation stays 0 |
| R09 | standard grant; level → 0, then back | invalidated |
| R10 | after remove and re-add, a fresh attestation | the fresh one finalizes, the old one is invalid |
| R11 | VALID grant, then removal, then a governance revoke | no cascade; the revoke subtracts XP once |
| R12 | finalize while paused, then unpause, with a removed attester | `Paused`, then invalidated |
| R13 | the 6-field `grants()` getter, the new getters, a fresh Registry | unchanged, present, accepted |
| R14 | an EAS-delegated attestation signed before a removal, submitted after re-add | `StaleAttesterEpoch`, no XP or quota used, since SEC-04. Until then it asserted the residual risk: still accepted, and it finalized. |

**A01–A05, run against `AgentXPResolverV01`:**

| ID | Scenario | Result |
|---|---|---|
| A01 | attester removed | `AttesterAuthorizationInvalidated`, no agent XP |
| A02 | agent suspended, then reinstated | `AgentBindingInvalidated` while suspended; it finalizes after reinstatement |
| A03 | the agent is unbound and re-bound (epoch 1 → 2) | `AgentBindingInvalidated`, although the agent is active |
| A04 | high-trust grant; level 2 → 1, then back to 2 | `AttesterAuthorizationInvalidated` |
| A05 | no change | finalizes; the agent XP counts for the current epoch |

## Mutation gates and baseline reproductions (`tests-v02/mutation/sec03-mutations.cjs`)

The method is SEC-01's and SEC-02's:
- every edit must match exactly once, and it names its target file;
- a compile failure is a harness error, never a kill;
- each scenario runs on its own and must fail with its expected message.

The expectations were written before the first run.

| Case | Mutation | Expected and observed |
|---|---|---|
| BASELINE-V01 | V01 without the SEC-03 behaviour: the original bug | R01, R02, R04, R05, R07, R09, R10 and R12 **fail because finalize went through**; R03, R06, R08, R11 and R13 pass |
| BASELINE-V02 | the same for V02 | the same |
| BASELINE-AGENT | the agent resolver without the attester and binding checks | A01–A04 fail because finalize went through; A05 passes |
| M1 | V01 finalize skips the rule-attester generation | killed by R02 and R10; R01, R04 and R05 still pass |
| M2 | V01 level generation not scoped by threshold (one counter) | killed by R08 (a 2 → 1 drop wrongly invalidates a standard grant), and by R07 and R09 (their per-threshold generation getters read wrong); R03 passes |
| M3 | V01 finalize skips the level generation | killed by R07 and R09; R02 and R08 still pass |
| M4 | V01 finalize omits the current allowlist and level checks | **equivalent mutant**, documented: every removal and every level drop below a threshold bumps a generation, so the generations alone reject the same grants. The checks stay as defence in depth, as in SEC-01's M3. All 14 V01 scenarios pass. |
| M5 | agent finalize skips the binding-epoch comparison | killed by A03; A02 and A05 still pass |
| M6 | agent finalize skips `binding.isActive` | killed by A02; A03 and A05 still pass |

**The first run disagreed with one expectation, M2.** It expected R07 and R09 to pass under M2.
- In both, `finalize` was rejected, as intended.
- Both scenarios then also read the per-threshold generation getters. Under this mutant those are wrong:
  - R07 reads 0 instead of 1 for threshold 2;
  - R09 reads 2 instead of 1 for threshold 1.
- So R07 and R09 also kill M2. This is the same situation as SEC-01's B02 under its M2.

The expectation was corrected, and R03 was added as the unaffected control. Every other case matched on the first run. No scenario was changed to fit the result.

## SEC-04 (decided: option A; implemented in p0-sec04-eas-delegation): EAS-delegated attestations signed before a removal

SEC-03 protects attestations that the resolver has **accepted**. It does not protect EAS-delegated attestations that were **signed but not yet submitted**. R14 asserts the residual behaviour as it is today:
1. An attester signs a delegated attestation, bound to its current EAS nonce and a deadline.
2. The owner removes the attester, then re-adds it before the deadline.
3. Anyone holding the signature submits it through `attestByDelegation`, and it is accepted.

This mirrors SEC-02 on `XPPolicyV03`, but the fix cannot be the same. The resolver never sees the signature: EAS verifies it, and the nonce belongs to the attester, not to the resolver.

**Options:**

| Option | What it does | Cost |
|---|---|---|
| A. An epoch in the schema | The schema gains a field, for example `uint256 attesterEpoch`, that must equal `attesterGeneration[ruleId][attester]`. This is the SEC-02 design. | A new schema string, so a new schema UID; every attester tool changes; the resolver rejects the old schema |
| B. The attester invalidates its own signatures | Removal procedure: the attester calls EAS `increaseNonce`, which invalidates every outstanding delegated signature. | A procedure, not a control; it needs the attester's cooperation, which a compromised key will not give |
| C. Short delegation deadlines | Signers use deadlines shorter than the shortest plausible remove-and-re-add cycle. | Shrinks the window, does not close it |
| D. Accept the risk for the pilot | Document it and keep the "never re-add a compromised key" rule. | The risk remains |

**Decision (owner, 2026-12-04): option A.** Until it is implemented, C applies as an interim measure.
- **The implementation PR must:**
  - add the epoch to the schema of all three resolvers, which gives a new schema UID each;
  - flip R14 to a rejection;
  - add scenarios and mutation gates.

## Still open

- **SEC-04:** decided (option A) and implemented; see [../p0-sec04-eas-delegation/README.md](../p0-sec04-eas-delegation/README.md).
- **The same items as for SEC-01 and SEC-02:**
  - a second toolchain, solc 0.8.34;
  - the deployment compiler pin and archive;
  - the migration map;
  - independent review and separate authorization before any Base Sepolia or production action.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
