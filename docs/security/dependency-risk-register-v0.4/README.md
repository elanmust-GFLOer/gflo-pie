# Dependency risk register v0.4: tests-v02 (DECIDED)

**Status: DECIDED.** v0.4 closes **`semver` GHSA-rfgr-cjwv-66j6 by upgrade** instead of accepting it, and carries the ten v0.3 acceptances over unchanged (same `expiresAt` 2027-03-31, same `reopenWhen`). [v0.3](../dependency-risk-register-v0.3/) stays unchanged.

## Why v0.4

- **On 2026-12-15, GitHub published GHSA-rfgr-cjwv-66j6** for `semver`: parsing a range string with a long run of `v` or `=` characters takes quadratic time (denial of service only). Moderate, CVSS 6.2. Affected `< 5.7.3`, `6.0.0 – < 6.3.2`, `7.0.0 – < 7.8.6`.
- **On 2026-12-21, run 50811392816 turned red** on the acceptance gate: `not accepted or expired (2): semver GHSA-rfgr-cjwv-66j6` (twice: one advisory, reported once per affected semver node group). Compile and the contract tests passed in the same run.
- **Fix, not exception:** the three semver nodes move within their own major. Only `tests-v02/package-lock.json` changes; `package.json` does not.

| Lockfile node | Before | After | Required by |
|---|---|---|---|
| `node_modules/semver` | 6.3.1 | 6.3.2 | `^6.3.0` |
| `node_modules/solc/node_modules/semver` | 5.7.2 | 5.7.3 | `^5.5.0` |
| `node_modules/hardhat/node_modules/solc/node_modules/semver` | 5.7.2 | 5.7.3 | `^5.5.0` |

## What was measured

| | |
|---|---|
| Base | `main` `3814ad0` |
| Command | `npm audit --json --package-lock-only`, Node v22.23.5, npm 10.9.9, 2026-12-21 |
| Exit code | 1 |
| Result | 18 flagged nodes (0 critical, 1 high, 3 moderate, 14 low); **semver no longer reported** |
| Also checked | `npm ci --ignore-scripts`; `npm run compile` (91 files); `npm test -- --no-compile` 228 passing |

**Observation:** this local measurement no longer lists glob `GHSA-c6wh-w8c3-cv3g`, while CI run 50811392816 still reported and accepted it the same day. The entry is kept unchanged; the CI audit stays authoritative. With the original lockfile, the same local audit does report semver (19 nodes), so the semver result is not an artefact of the advisory source.

## The decision

- **The owner's decision:** close semver GHSA-rfgr-cjwv-66j6 by this upgrade and carry the ten v0.3 acceptances over unchanged until 2027-03-31 ("Igen", Claude session, 2026-12-21 21:07 Europe/Bratislava), after the changes and their security effect were stated.
- The owner's merge of this register is the binding confirmation.
- Recorded in [register.json](./register.json): `decision.status`, `by`, `at`, `what`, `how`.
