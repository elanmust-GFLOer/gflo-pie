# Dependency risk register v0.3: tests-v02 (DECIDED)

**Status: DECIDED.** This is v0.2 with one more bounded acceptance: **`glob` GHSA-c6wh-w8c3-cv3g**. It expires on **2027-03-31**, like every other entry, and reopens earlier on any of its `reopenWhen` conditions.

Nothing here fixes a package. [v0.2](../dependency-risk-register-v0.2/) stays unchanged, and so does [v0.1](../dependency-risk-register-v0.1/).

## Why v0.3

- **On 2026-12-04, GitHub published GHSA-c6wh-w8c3-cv3g:** "Glob: Absolute `ignore` pattern silently bypassed when `root`/`cwd` path contains braces". It is moderate, it affects `glob <= 14.0.5`, and it is fixed in 14.0.6.
- **On 2026-12-07, the weekly `pr14-dependency-audit` run on `main` turned red** (run 47879492736): `not accepted or expired (1): glob GHSA-c6wh-w8c3-cv3g`. The lockfile had not changed; a new advisory had appeared.
  - The gate behaved as designed: anything new keeps the check red.
  - Because of it, the EA readiness gate `gate-dependency-acceptance` reads a failed latest run.
- **The owner's decision:** "accept in v0.3" (Elfogadás v0.3-ban), bounded until 2027-03-31, in the EA session on 2026-12-07.
  - The owner's merge of this register is the binding confirmation.
  - The decision is recorded in [register.json](./register.json) on the `glob` leaf: `decision.status`, `by`, `at`, `expiresAt`, `how`.

## What was measured

| | |
|---|---|
| Tree | `tests-v02/` on `main` `69c6eab` (the merge of #57) |
| Command | `npm audit --json --package-lock-only`, Node 22, npm 10.9.9, on 2026-12-07 |
| Exit code | 1 |
| Lockfile | sha256 `fe0e9533…`, **the same lockfile v0.2 measured** |
| Result | 18 flagged nodes (0 critical, 1 high, 3 moderate, 14 low): 6 leaves with **10** advisories, and 12 propagated nodes |

**Compared with the v0.2 measurement,** the only difference is the new `glob` advisory. The `glob` node's range changed accordingly, from `9.0.0 - 13.0.7` to `<=14.0.5`. No advisory disappeared, and no other advisory changed.

## The new entry

| Leaf | Severity | Advisory | Why it is bounded-acceptable | Reopens when |
|---|---|---|---|---|
| `glob` 10.5.0 | moderate | GHSA-c6wh-w8c3-cv3g | The flaw needs an absolute `ignore` pattern and a `root` or `cwd` path with braces. Only Mocha's command-line file lookup uses glob. It calls `glob.sync(pattern, { nodir, windowsPathsNoEscape })` with no `ignore` option, and Hardhat's test task does not load it. No tracked path contains a brace. | the existing glob conditions (mocha command, `--watch`, a Hardhat or Mocha version change, expiry), or a root, cwd or checkout path with braces |

**The fix was not evaluated.** npm audit reports `fixAvailable: true`, but the first patched glob (14.0.6) is outside Mocha 11.8.0's `glob ^10.4.5` range.

**The reachability is a static reading,** as in v0.2. `register.json` lists what is not demonstrated: `lib/cli/watch-run.js` was not read in full, and `--watch` already reopens the entry.

The other five leaves and their decisions are unchanged from [v0.2](../dependency-risk-register-v0.2/README.md#the-decisions).

## What reads this register

`pr14-dependency-audit.yml` now uses v0.3. `register.json` → `acceptance.entries` lists the **10** accepted `(package, advisory, expiresAt)` triples. The check passes only if all of these hold:
- every advisory `npm audit` reports is in this list, for the same package;
- the run's UTC date is on or before the entry's `expiresAt`;
- the lockfile is the one this register measured.

Anything new keeps the check red, as on 2026-12-07.

**Out of scope:** the repository root's `package-lock.json` is outside `tests-v02` and outside this register. Its Dependabot alert for the same advisory is unchanged.

Files: [register.json](./register.json), [npm-audit-raw.json](./npm-audit-raw.json), [sha256.txt](./sha256.txt). None of these files contains an e-mail address or a credential-like string.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
