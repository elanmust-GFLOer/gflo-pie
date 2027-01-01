# Dependency risk register v0.5: tests-v02 (DECIDED)

**Status: DECIDED.** The owner accepted the two `glob` advisories on 2027-01-01, until 2027-03-31. [v0.4](../dependency-risk-register-v0.4/) stays unchanged.

## Why v0.5

New advisories turned the gate red on `main`: 11 findings were not accepted by v0.4.

| Package | Before | After | Result |
|---|---|---|---|
| `ws` (under ethers) | 8.23.0 | 8.23.4 | fixed |
| `ws` (under hardhat) | 7.5.14 | 7.5.16 | fixed |
| `js-yaml` (under mocha) | 4.3.2 | 4.3.3 | fixed |
| `glob` (under mocha) | 10.5.0 | 10.5.0 | no compatible fix; **accepted until 2027-03-31** |

## Newly accepted, until 2027-03-31

- `glob` GHSA-ph72-6qx5-m2gq (moderate): wrong results with `includeChildMatches:false` and special characters in directory names.
- `glob` GHSA-w4g8-mp59-hhc3 (low): some ignore rules can be bypassed.

The fixes are in glob 15, outside Mocha 11's `^10.4.5`. Mocha 11.8.0 uses glob only in its command-line code and passes neither option. A require hook recorded **no glob module** during the full `npm test` run (228 passing).

The ten v0.4 acceptances are carried over with the same expiry and `reopenWhen` conditions.

## Measurement

`npm audit --json --package-lock-only`, 2027-01-01, base `f28d3ee`: 18 flagged nodes (0 critical, 1 high, 3 moderate, 14 low). The high one is `serialize-javascript`, already accepted in v0.4.

## The decision

Recorded in [register.json](./register.json): `decision.status`, `by`, `at`, `what`, `how`.
