# two.tap research: local PIE V02 attester lifecycle

**2026-12-20 · Scoped local PASS (3/3), no live-chain or partner validation.**

PIE source: `3814ad02ac1b212550ad6cea918580b24c2dfa0f`. This run supplements the synthetic decision model. It uses three existing, unchanged V02 tests on the isolated Hardhat network (chain ID 31337).

| Case | Observed |
| --- | --- |
| R01-V02 | Attester removal before finalization is refused with `AttesterAuthorizationInvalidated`. The grant remains PENDING and valid earned XP is zero. |
| R03-V02 | An unchanged grant finalizes once, becomes VALID and earns 100 fixture XP. Repeat finalization is refused. |
| R11-V02 | Attester removal after finalization leaves the VALID grant unchanged. A distinct governance revocation changes it to REVOKED and reduces valid earned XP to zero. |

Three tests passed, zero failed, exit 0. Other cases were excluded by the filter, not counted. Node 24.24.0, npm 11.21.3, Hardhat 2.29.2, solc 0.8.28, Cancun. Tracked checkout unchanged.

From `tests-v02` at the pinned source:

```sh
npm ci --ignore-scripts --no-audit --no-fund
CI=true HARDHAT_DISABLE_TELEMETRY=1 GFLO_SOLC=0.8.28 npm test -- test/EASResolvers.sec03-regression.cjs --network hardhat --grep 'R(01|03|11)-V02:'
```

- Lockfile SHA-256: `fe0e95331e32580b43fb6697648dd4775c8eeca99fc0f2db648245f7f3ef73ff`
- Test file SHA-256: `589c971012b698a47ef4678e5d3eb841cdd04bc6b15073fad320956e0ee24727`

This is contract state read-back on a local fixture, not independent ledger evidence. It does not evaluate OctoPass consent revocation, TAP02 acceptance, partner interoperability, or live XP. Pilot OFF.
