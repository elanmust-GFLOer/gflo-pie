# EA-FL-001-A — Forecast & Calibration scorer

Status: **DESIGN / PROTOCOL v0.1, offline tooling.**
- No real forecast has been recorded yet: n = 0, so the real Brier score is N/A.
- It does not replace any gate. G02 is still NOT RUN.
- Pilot OFF · Base Sepolia BLOCK · Production NO-GO.

This directory belongs to the GFLO EngineeringAgent (see `docs/DESIGN-006-engineering-agent.md`). It measures whether the agent's forecasts about its own engineering work are calibrated. For example: "this candidate will pass all 56 regression cases on a qualified runner". The forecast is committed before the outcome is known, and scored after an independent resolution.

## Rules

- **I11, direction not location.** PIE must never depend on this code. Files under `ea/` may read PIE files; no PIE file, script or other CI workflow may reference `ea/`.
  - `test/isolation.test.cjs` enforces this and fails closed.
  - The scan is deny-by-default: every code file in the repository except `ea/` itself and the two EA workflows, including root-level files and directories that do not exist yet.
  - `.github/workflows/ea-isolation-guard.yml` runs it on every pull request and every push to `main`, with no path filter.
  - Until branch protection makes it a required check, the guard reports a violation but does not block a merge.
- **No authority.** The scorer grants nothing: no XP, tier, permission or signature. It has no network access, no credentials and no model. Its output is advisory data for humans.
- **No dependencies.** It uses only Node built-ins (`node:test`, `node:crypto`). There is no lockfile because there is nothing to lock.

## What is here

| Path | What it is |
|---|---|
| `schema/forecast-record-v0.1.schema.json` | JSON Schema 2020-12 for F01 forecast records and F03 resolution records |
| `src/scorer.cjs` | validation, `commitmentHash` (F02) and `score` (F04) |
| `test/scorer.test.cjs` | synthetic tests |
| `test/conformance.test.cjs` | schema ↔ scorer agreement: runs the scorer over the shared corpus and checks the numbers both sides hard-code |
| `test/fixtures/conformance-v0.1.json` | the shared corpus: 81 synthetic records with the verdict both the schema and the scorer must give |
| `test/isolation.test.cjs` | the I11 guard: a repository-wide scan, with two negative controls (the detector, and the scanner on a temporary tree) |

## Records

**Forecast (F01).** It records:
- `forecastId`, `version` and `supersedes`. A change is a new version that names the commitment hash it replaces; the old version is kept.
- `event`, and `scope` (repository and 40-hex commit).
- `deadlineUtc`.
- `p` in [0, 1], or `null` to abstain.
- `baselineP`: 0.5 at first; later only a value fixed in advance from past data.
- `sources`, `model` (product, promptVersion), `counterArguments`, `resolutionRule`.
- `dependencyGroup`: dependent forecasts share one.

**Commitment (F02).** `commitmentHash(record)` is `0x` + sha256 over canonical JSON (sorted keys, ECMAScript shortest number form, the RFC 8785 number format). It must be recorded somewhere append-only before the outcome is known.

The project's `canonical()` in `tests-redteam5b/pilot/evidence-checker.cjs` is not reused here, because it accepts safe integers only and a probability is a fraction. On integer-only data both produce the same bytes; a test checks this.

**Timestamps.** `deadlineUtc` and `resolvedAt` are UTC with a literal `Z` only, for example `2027-01-01T00:00:00Z`. Offsets such as `+00:00` are rejected by both the schema and the scorer. One instant must have one canonical form, otherwise the same record could get different commitment hashes. The date must exist (no 30 February), the hour is 00–23 and the second 00–59: no leap second.

**Limits.** `event` ≤ 500, `resolutionRule` ≤ 1000, `dependencyGroup` ≤ 120, `model.product` and `model.promptVersion` ≤ 80, `resolver` ≤ 200 characters, counted in Unicode code points (an emoji is one). `version` is a safe integer (≤ 2^53 − 1). Version 1 has `supersedes: null`; every later version names a commitment hash.

**Resolution (F03).** It records `forecastId`, `outcome`, `evidenceRef`, `resolver` and `resolvedAt`. The outcome is one of:
- `PASS` = 1;
- `FAIL` = 0;
- `UNRESOLVED`: never counted as 0, it only lowers coverage.

The resolver must not be the forecaster. The process checks this, not the code.

## Scoring (F04)

`score(forecasts, resolutions)` throws on a duplicate forecast ID, a duplicate resolution or a resolution for an unknown ID. It returns:

| Field | Meaning |
|---|---|
| `brier` | mean of (p − y)² over resolved, non-abstained forecasts; `null` if none |
| `brierBaseline` | the same with each forecast's `baselineP` |
| `bss` | 1 − brier / brierBaseline; `null` when the baseline score is 0 |
| `nForecasts`, `nAbstained`, `nResolved`, `nUnresolved`, `nPending` | the denominators, always reported |
| `forecastCoverage`, `resolutionCoverage` | coverage ratios; `null` when the denominator is 0 |
| `nDependencyGroups`, `nResolvedDependencyGroups` | dependent forecasts are not independent evidence; the effective sample is at most the group count |
| `calibration` | 10 bins with count, mean p and observed rate |

Results do not depend on input order, because sums run in `forecastId` order.

Out of scope for v0.1:
- re-weighting by dependency group;
- the F05 learning loop;
- choosing the resolver.

The 30 / 100 / 300 resolved-case checkpoints are informative only, not statistical guarantees.

## Known limitations (v0.1)

Read these before relying on a score. EA-FL-001-B addresses A–C; D is an owner decision.

- **A. A commitment is not a timestamp.**
  - `commitmentHash` binds the content of a record, not its time. It does not show that the forecast was made before the outcome was known.
  - Showing that needs an outside witness, for example a commit merged into a `main` that cannot be rewritten, or a transparency-log entry. v0.1 has none.
  - A witness only shows that the forecast existed by a given time. It does not show that the forecaster could not see the outcome earlier, so the resolution rule must name an outcome the forecaster cannot observe.
- **B. The resolver is not checked.**
  - `resolver` and `evidenceRef` are free text. The scorer does not check that they are authentic, authorised or independent of the forecaster.
  - The planned answer depends on the kind of event:
    - for a mechanical event, such as a test count, the outcome is recomputed from evidence pinned by sha256, so the resolver need not be trusted;
    - judgment-based resolutions are reported separately until an independent party is named.
  - No code can prove real-world independence (Sybil, collusion).
- **C. The version chain is not checked.**
  - `supersedes` is checked for its format only. The scorer does not check that the version it names exists.
  - `score()` accepts one record per `forecastId`, so the versions of one forecast cannot be scored together.
  - A later version may change any field, including `baselineP`, which would make the BSS gameable.
  - A resolution names a forecast ID, not a version.
  - Until v0.2, give `score()` only the current version of each forecast. By process, treat a changed `event`, `deadlineUtc`, `baselineP` or `resolutionRule` as a new forecast.
- **D. The I11 guard reports; it does not block.**
  - No branch rule requires the guard to pass.
  - gflo-pie has an active ruleset ("Gpie": no deletion, no force-push, Copilot review), but its target list is empty, so it applies to no branch (K14 in DESIGN-006).
  - Making the guard a required check is an owner decision. The guard is ready for it: it has no path filter, so it reports on every pull request. The owner's steps, in Settings → Rules → Rulesets → Gpie:
    - target: include the default branch;
    - add *Require status checks* with `ea-isolation-guard` from GitHub Actions;
    - do not require approvals: every pull request here is opened from the owner's account, and nobody can approve their own pull request.
  - The ruleset's existing rules would then also apply to `main`: no deletion and no force-push.

## Run

```
cd ea/forecast-calibration
node --test
```

**Schema ↔ scorer.** The schema and the scorer are two implementations of one rule set, so they are tested against one corpus. CI runs the scorer over `test/fixtures/conformance-v0.1.json`. The schema side needs a validator library, which this package does not install, so it is checked outside CI: on 2026-11-30 all 81 cases matched with Ajv 8.17.1 (draft 2020-12) and ajv-formats 3.0.1. On a schema change, re-run that cross-check and add the case that motivated the change to the corpus.

CI:
- `.github/workflows/ea-forecast-calibration.yml` runs all tests on Node 22.23.3 and 24.22.3. It triggers only when `ea/**`, that workflow or `tests-redteam5b/pilot/evidence-checker.cjs` changes.
- `.github/workflows/ea-isolation-guard.yml` runs only the isolation test (job `ea-isolation-guard`, Node 22.23.3). It has no path filter and runs on every pull request and every push to `main`.
