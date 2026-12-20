# two.tap: revocation timing and evidence boundaries

**Status (2026-12-20): synthetic decision model 6/6; PIE runtime NOT RUN.**

## Source reviewed

- Repository: `elanmust-GFLOer/gflo-pie`
- Baseline: `3814ad02ac1b212550ad6cea918580b24c2dfa0f`
- [XPAttestationResolverV02.finalize](https://github.com/elanmust-GFLOer/gflo-pie/blob/3814ad02ac1b212550ad6cea918580b24c2dfa0f/contracts/XPAttestationResolverV02.sol#L173-L182) rechecks the attester's authorization before finalizing a pending grant. This is not a check of OctoPass user consent, proof of execution, or acceptance of evidence by TAP02.

## Model and observations

A local, in-memory JavaScript model compared six predeclared verdict tuples with actual output. The fixture assumes revocation is immediate, the grant scope matches, and the supplied event order and read-back scope are authoritative **within the model only**. Times and state values are synthetic. TAP02 was not evaluated in any case.

| Case | Authorization in fixture | State evidence in fixture |
|---|---|---|
| Finalization precedes revocation; matching read-back 100 → 110 | ALLOW_FIXTURE | CHANGED |
| Revocation precedes finalization decision; matching read-back 100 → 100 | DENY_FIXTURE | UNCHANGED_IN_SCOPE |
| Event order unavailable | UNKNOWN | UNKNOWN |
| Refusal without independent read-back | DENY_FIXTURE | UNKNOWN |
| Read-back from a different target | DENY_FIXTURE | UNKNOWN |
| Read-back from a different time window | DENY_FIXTURE | UNKNOWN |

All six expected tuples matched. A denial is not proof of no state change. A scoped no-change observation does not establish a universal non-event. TAP02 is acceptance of evidence, not execution or retroactive authorization.

## Limits and next step

No PIE contract, EVM, OctoPass, or external system was run. No independent state read-back, partner validation, release authorization, or XP eligibility was established. Pilot OFF. A later study should validate the attester lifecycle on the pinned source separately from the user's consent and from evidence acceptance.
