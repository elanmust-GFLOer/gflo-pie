# DT-01: dependency traps (pilot)

**Status:** pilot, in review. This proposes a way to find hidden dependencies before CI or a real environment finds them. It does not change any security gate.

## Where the idea comes from

On #56, the `deploy-archive` CI job failed with **HH700** (`Artifact for contract "PIECoreIgnitionV01" not found`), although the same test was green locally.
- **The job** compiled only the solc 0.8.34 Hardhat build (`.artifacts-0.8.34`), but ran the test without `GFLO_SOLC`, so Hardhat looked in the default `.artifacts`.
- **Locally,** that folder was still there from an earlier compile, so the test silently depended on leftover state.
- **The diagnosis:** it was reproduced in a clean copy and fixed by running the test against the build the job compiled (`639b087`).

The owner's idea: generate **dependency traps** that bring such hidden dependencies and obstacles to light on purpose.

**How it narrows the search:** each trap is a declared expectation, written before the first run: "take this dependency away, and it must fail here, like this", or "it must not fail". The result is evidence that a dependency is real, declared and loud when missing, or hidden. This is the discipline of the mutation gates, applied to the environment instead of the code.

## How it runs: `tests-v02/traps/dependency-traps.cjs`

- **A fresh copy per trap group:** each group of traps runs in a fresh copy of the repository, built from `git ls-files`, as a CI checkout has it. The installed `node_modules` are symlinked in. **The working tree is never touched**; `git status` is the same before and after.
- **One verdict per trap:** each trap records its mutation, its expectation, what was observed (exit code and the output tail) and a verdict. The verdict is `AS EXPECTED` or `NOT AS EXPECTED`.
- **The report:** `tests-v02/evidence/dependency-traps/report.json` (gitignored). The script exits 0 only if every trap behaved as expected.
- **Local use, before a push:**
  - `node traps/dependency-traps.cjs`
  - `node traps/dependency-traps.cjs --only TR-01,TR-05`
  - `--keep` keeps the copies for inspection.
- **CI:** `.github/workflows/dependency-traps.yml` runs weekly (Wednesday 04:23 UTC), on demand, and when the traps change, and uploads the report. **As a pilot it is not part of the P0 release gate.** Promoting it into the gate is the owner's decision.

## The traps (expectations written before the first run)

| ID | Mutation | Expectation | First run (2026-12-06) |
|---|---|---|---|
| TR-01 | clean copy with only the solc 0.8.34 Hardhat build; `DeployArchive` without `GFLO_SOLC` | fails with **HH700**. This is the #56 trap, kept as regression evidence. | as expected |
| TR-02 | the same copy, `GFLO_SOLC=0.8.34` | passes: 4 passing | as expected |
| TR-03 | `GFLO_SOLC=0.8.99` | fails at config load: `Unsupported GFLO_SOLC` | as expected |
| TR-04 | the deployment compiler lock is not installed (no `tests-redteam5b/node_modules`) | `build-archive` and the 0.8.34 Hardhat compile both fail loudly: `Cannot find module 'solc'` | as expected |
| TR-05 | the tested build was never compiled (no `.artifacts-0.8.34`) | `build-archive --check` fails: `missing .artifacts-0.8.34` | as expected |
| TR-06 | one archived file changed (a trailing space) | `--check` fails naming the file; `DeployArchive`'s SHA256SUMS test fails (1 failing) | as expected |
| TR-07 | a deployment contract changes (a comment) and the archive is not regenerated | `--check` fails: `differs: contracts/PathRuleRegistryV01.json` | as expected |
| TR-08 | every `tests-v02` test file alone, then all files in reverse order | every file passes alone; the reversed run passes with the same total | as expected: 12 files, 167 = 167 |

**On the first run, every trap behaved as expected.** No hidden dependency was found beyond the #56 one, which TR-01 now keeps as evidence.

## Limits

- **A trap only catches what it perturbs.** Eight traps do not prove there are no other hidden dependencies.
- **Time:** the run takes about a minute plus four Hardhat compiles. That is why it runs weekly and not on every PR.
- **The expectation is written first.** A trap that behaves otherwise is a finding. Its expectation may change only with a documented reason, as with the mutation gates.

## Adding a trap

Add an entry to `TRAPS` in `dependency-traps.cjs` with these fields:
- `id` and the copy it needs (`A`–`E`; see `SETUP`);
- the `mutation` and the `expected` result, in words;
- a `run` that applies the mutation in the copy;
- a `check` that decides the verdict.

**Write the expectation before the first run.** Good next candidates:
- **Network denied** for the read-only tools;
- **A fake clock** for the dependency-risk register's 2027-03-31 expiry;
- **The bridge without `GFLO_XP_RESOLVER_LEGACY`**, which the BridgeWorker cases already partly cover.

## Relation to gflo-ea

The report is a set of claims, each with a verdict. The EngineeringAgent (EA-01) could later read it as evidence. Under I11, gflo-pie never depends on EA code; the traps and their report do not reference the EA directory.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
