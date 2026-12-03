# Dependency risk register v0.2: tests-v02 (DECIDED)

**Status: DECIDED.** These are the advisories left in `tests-v02` after the Hardhat 2.29.2 upgrade (#47), with the owner's decisions. All six leaves are **bounded acceptances**:
- each expires on **2027-03-31**;
- each reopens earlier on any of its `reopenWhen` conditions.

Nothing here fixes a package. [v0.1](../dependency-risk-register-v0.1/) stays as it was proposed.

**How the decision was made:**
- The owner chose "accept all six, bounded, until 2027-03-31" in the EA session on 2026-12-03.
- The owner's merge of this register is the binding confirmation.
- The decisions are recorded per entry in [register.json](./register.json): `decision.status`, `by`, `at`, `expiresAt`, `how`.

## What was measured

| | |
|---|---|
| Tree | `tests-v02/` after the upgrade (commit `cbc3cfd`, the head of #47) |
| Command | `npm audit --json --package-lock-only`, Node 22, npm 10.9.9 |
| Exit code | 1 |
| Result | 18 flagged nodes (0 critical, 1 high, 3 moderate, 14 low): 6 leaves with 9 advisories, and 12 propagated nodes |

Closed by the upgrade, compared with v0.1: `undici`, `@fastify/busboy`, `adm-zip`, `uuid`, `follow-redirects`, `ws`. See [the upgrade evidence](../hardhat-2.29.2-upgrade/).

## The decisions

| Leaf | Severity | Advisories | Why it is bounded-acceptable | Reopens when |
|---|---|---|---|---|
| `serialize-javascript` 6.0.2 | high | GHSA-5c6j-r48x-rmvq, GHSA-qj8w-gfj5-8c6v, GHSA-m5mm-p8h7-m29v | Mocha 11.8.0 uses it only in parallel mode (`lib/nodejs/buffered-worker-pool.js`); nothing passes `--parallel` | `--parallel` or `mocha.parallel` is used |
| `glob` 10.5.0 | moderate | GHSA-3g3m-2fjr-6pw4 | Only Mocha's command-line file lookup (`lib/cli/`) uses it. Hardhat's test task builds `new Mocha()` and adds the files itself. | tests run through the mocha command or `--watch` |
| `minimatch` 9.0.9 | moderate | GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 | the same as glob | the same as glob |
| `diff` 7.0.0 | low | GHSA-73rr-hh4g-fpgx | Mocha calls only `createPatch`; the advisory is about `parsePatch` and `applyPatch` | a caller of `parsePatch` or `applyPatch` is added |
| `cookie` 0.4.2 | low | GHSA-pxg6-pf52-xh8x | Hardhat's Sentry reporting only: off on CI, off without consent | telemetry consent is given |
| `elliptic` 6.6.1 | low | GHSA-848j-6mx2-7j84 | the ethers v5 packages inside Hardhat; the tests use ethers v6 and synthetic keys only | a real key, mnemonic or signer is added |

Every leaf also reopens when Hardhat or Mocha changes version, or when the expiry passes.

Every reachability statement is a static reading of the named files. `register.json` lists, per leaf, what is not demonstrated and which run would demonstrate it.

**The threat model** is the same for every leaf:
- Attacker-controlled input reaches the package on a developer machine or a CI runner.
- No contract, deployment or chain transaction depends on it.
- CI runners hold no secrets and only a `contents: read` token.

## What reads this register

`register.json` → `acceptance.entries` lists the 9 accepted `(package, advisory, expiresAt)` triples. A separate PR wires `pr14-dependency-audit` to `main` and lets it pass only if both of these hold:
- every advisory `npm audit` reports is in this list, for the same package;
- the run's UTC date is on or before the entry's `expiresAt`.

Any new advisory, any other package, or an expired entry keeps the check red.

Files: [register.json](./register.json), [npm-audit-raw.json](./npm-audit-raw.json), [sha256.txt](./sha256.txt). Neither file contains an e-mail address or a credential-like string.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
