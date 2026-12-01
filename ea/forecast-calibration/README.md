# EA-FL-001 — Forecast & Calibration scorer (A: v0.1, B: v0.2, C: v0.3)

Status: **DESIGN / PROTOCOL, offline tooling.** v0.1 (`score`) is unchanged; v0.2 (`scoreV2`, EA-FL-001-B) adds the version chain, witness timing and recomputed mechanical outcomes. v0.3 (`scoreV3`, EA-FL-001-C) turns every outcome, positive or negative, into knowledge. The ledger uses v0.3.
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
  - Since 2026-12-01 it is a required, strict check on `main` (the Gpie ruleset), so a violation blocks the merge ([evidence](../../docs/evidence/gflo-pie-ruleset/2026-12-01/README.md)).
- **No authority.** The scorer grants nothing: no XP, tier, permission or signature. It has no network access, no credentials and no model. Its output is advisory data for humans.
- **No dependencies.** It uses only Node built-ins (`node:test`, `node:crypto`; `node:child_process` for the local git witness). There is no lockfile because there is nothing to lock.

## What is here

| Path | What it is |
|---|---|
| `schema/forecast-record-v0.1.schema.json` | JSON Schema 2020-12 for F01 forecast records and F03 resolution records |
| `src/scorer.cjs` | validation, `commitmentHash` (F02) and `score` (F04) |
| `test/scorer.test.cjs` | synthetic tests |
| `test/conformance.test.cjs` | schema ↔ scorer agreement: runs the scorer over the shared corpus and checks the numbers both sides hard-code |
| `test/fixtures/conformance-v0.1.json` | the shared corpus: 81 synthetic records with the verdict both the schema and the scorer must give |
| `test/isolation.test.cjs` | the I11 guard: a repository-wide scan, with two negative controls (the detector, and the scanner on a temporary tree) |
| `schema/forecast-record-v0.2.schema.json` | v0.2: forecast, witness and resolution records |
| `src/scorer-v2.cjs` | v0.2 validation, `commitmentHashV2` and `scoreV2` |
| `src/git-witness.cjs` | the GIT_MERGE witness: the first-parent commit that added a record to `main` |
| `policy/forecast-policy-v0.1.json` | the pinned, human-reviewed policy; `mainProtected: false` |
| `test/scorer-v2.test.cjs`, `test/git-witness.test.cjs` | v0.2 synthetic tests; the witness test uses a temporary local repository |
| `test/conformance-v0.2.test.cjs`, `test/fixtures/conformance-v0.2.json` | schema v0.2 ↔ scorer v0.2 agreement: 64 cases |
| `schema/forecast-record-v0.3.schema.json` | v0.3: forecast, witness, resolution and lesson records |
| `src/scorer-v3.cjs` | v0.3 validation, `commitmentHashV3` and `scoreV3` (built on the shared v0.2 core) |
| `src/outcome-digest.cjs` | the machine-computed facts of a resolved forecast and their commitment |
| `policy/reference-classes-v0.1.json` | the pinned list of reference classes |
| `test/scorer-v3.test.cjs`, `test/outcome-digest.test.cjs` | v0.3 synthetic tests |
| `test/conformance-v0.3.test.cjs`, `test/fixtures/conformance-v0.3.json` | schema v0.3 ↔ scorer v0.3 agreement: 71 cases |
| `ledger/` | the append-only record of real forecasts, with its protocol (`ledger/README.md`); empty, n = 0 |
| `src/score-ledger.cjs`, `test/score-ledger.test.cjs` | scores the ledger as it stands on `main`: records, evidence and policy are read from the ref, witnesses from git |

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

## v0.2 (EA-FL-001-B)

v0.2 answers limitations A–C below as far as code can. What it cannot do is said in each part.

**Records** (`schema/forecast-record-v0.2.schema.json`). Same rules as v0.1 for IDs, timestamps, limits and probabilities, plus:
- forecast:
  - `forecaster: { type, id, operator }`, where `type` is an EAR actor type and `operator` is the party that runs an agent, or `null`;
  - `resolutionRule: { kind, text, check }`. `MECHANICAL` needs `check: { type: TAP_SUMMARY | MOCHA_SUMMARY, expectedPass }`; `JUDGMENT` has `check: null`.
- witness: `{ commitment, type: GIT_MERGE | REKOR | RFC3161, ref, witnessedAt }`. An outside party saw this commitment at this time.
- resolution: `forecastCommitment` (the chain head it resolved), `outcomeKnownAt` (when the outcome became knowable), `evidence: { uri, sha256 }` and `resolver: { type, id, operator }`.

**C, the version chain.** `scoreV2` keeps every version and throws on:
- `ORPHAN_VERSION`, `VERSION_GAP`, `VERSION_FORK`: versions start at 1 and are contiguous;
- `BROKEN_CHAIN`: a version must name the commitment of the one before;
- `IMMUTABLE_FIELD_CHANGED`: `event`, `scope`, `deadlineUtc`, `baselineP`, `resolutionRule`, `dependencyGroup` and `forecaster` never change. Only `p`, `sources`, `model` and `counterArguments` may. A changed question is a new forecast, and the baseline cannot be moved afterwards.
- `VERSION_AFTER_RESOLUTION`, `UNKNOWN_COMMITMENT`: a resolution names the chain head, so a version added later is rejected.

**A, time.**
- The scored version is the latest one with a witness before `outcomeKnownAt` (strictly) and no later than the deadline. The earliest witness of a commitment counts; at the same instant the stronger grade wins, then type and ref in text order, so the input order never changes the result.
- Without such a version the forecast is `UNWITNESSED` or `LATE`. It is counted and excluded, never scored.
- `src/git-witness.cjs` derives a GIT_MERGE witness from a local clone: the first-parent commit on `main` that added the record. It reads the record from that commit, so a later edit does not change what was witnessed. Use a full clone: CI checkouts are shallow unless `fetch-depth: 0`.
  - **Main only:** the ref must be `main` or `origin/main` (the default is `main`, not the checkout's `HEAD`). A feature branch's commit carries a date its author sets.
  - **A merge commit only:** the commit that added the record must have at least two parents (`NOT_A_MERGE` otherwise). A commit pushed straight to `main` carries a date its pusher sets.
- **Grade.** While `policy/forecast-policy-v0.1.json` says `mainProtected: false`, a GIT_MERGE witness is graded `REPORTED_ONLY`: main could be rewritten, and a merge commit with any date could be crafted and pushed. Set it to `true` only when a ruleset on `main` forbids deletion and force-push and allows changes only through pull requests, so that GitHub creates the merge commits. REKOR and RFC3161 witnesses are also `REPORTED_ONLY`, because v0.2 does not verify their signatures. The policy changes only through a reviewed pull request.
- **Cannot do:** a witness shows that a forecast existed by a time. It does not show that the forecaster could not see the outcome earlier. The rule must name an outcome the forecaster cannot observe, for example a run on a qualified runner it has no access to.

**B, the resolver.**
- `MECHANICAL`: the scorer recomputes the outcome from the evidence log. The caller passes the log bytes in `options.evidence`, keyed by sha256.
  - The log must hash to the pinned sha256, and each summary counter must appear exactly once. A log with two runs in it proves nothing.
  - `VERIFIED` when the recomputed outcome matches the resolution; `MISMATCH` when it differs or the bytes do not match the hash; `UNVERIFIABLE` when the log is missing or ambiguous.
  - The resolver need not be trusted.
- `JUDGMENT`: reported as `JUDGMENT_UNVERIFIED` and never part of the headline score (owner decision, 2026-11-30).
- Every resolution gets `independence`: `CONFLICT` for the same party, the forecaster's operator, a sibling agent of the same operator, or an agent the forecaster operates; otherwise `NO_OBVIOUS_CONFLICT`.
- **Cannot do:** real-world independence (Sybil, collusion). The forecaster's operator, the owner, is not an independent resolver of its judgment forecasts either (DESIGN-003). Signed resolutions and a resolver registry are deferred until an independent party is named.

**Headline score.** `brier`, `brierBaseline`, `bss` and `calibration` cover only forecasts that are `MECHANICAL`, `VERIFIED`, witnessed in time and not abstained (`status: SCORED`). Every exclusion is counted:
- `nPending`, `nUnresolved`, `nUnwitnessed`, `nLate`, `nAbstained`;
- `nVerified`, `nUnverifiable`, `nMismatch`, `nJudgment`, `nConflicts`.

Also reported:
- `nVersions`, `nRevised` and `brierFirstVersion`, which show whether revising helped;
- `witnessGrade`;
- per-forecast `forecasts[]` with `scoredVersion`, `timing`, `verification`, `independence`, `witnessGrade` and `status`.

## v0.3 (EA-FL-001-C): from outcomes to knowledge

v0.3 keeps every v0.2 rule and makes each outcome usable later. A failure is not only a lower score: it says what broke, where and why. A pass confirms which assumptions held. A run that was not possible says what the runner or the process lacked. This is the F05 learning loop: the facts are computed by machine, the interpretation is the EA's, and the owner's merge approves it.

**New in the records** (`schema/forecast-record-v0.3.schema.json`):
- forecast: `referenceClass`, from `policy/reference-classes-v0.1.json`. It is fixed before the outcome and never changes, so per-class counts are not chosen afterwards.
- MECHANICAL check: `onCrash`. With `FAIL`, a log without a summary but with exactly one `EA_RUN_EXIT_CODE=<n>`, n not 0, is a FAIL. The most likely failure of code that never ran, a compile or load error, is then counted and described instead of being dropped as UNVERIFIABLE.
- resolution: `unresolvedReason` (`RUN_NOT_STARTED`, `RUNNER_NOT_QUALIFIED`, `DEADLINE_PASSED`, `OTHER`), required for UNRESOLVED and null otherwise.
- lesson: `forecastId`, `version`, `supersedes`, `resolutionCommitment`, `digestCommitment`, `findings` (1–20), `proposals` (0–10) and `author`.

**The facts** (`src/outcome-digest.cjs`). For every resolved forecast:
- the category: `CONFIRMED`, `DEFECT_SIGNAL`, `CRASH_BEFORE_SUMMARY`, `RUN_NOT_POSSIBLE`, `EVIDENCE_GAP`, `RESOLVER_MISMATCH` or `JUDGMENT_ONLY`;
- from the log: the summary counters, the exit code, up to 50 failing cases with their first error lines (mocha, TAP and the spec reporter), and the first error of a run that stopped early;
- the forecast error: squared error, first-version squared error and its direction (`TOO_HIGH`, `TOO_LOW` or `EXACT`), only for scored forecasts;
- `digestCommitment`, sha256 over canonical JSON. Anyone can recompute it from the ledger.

**What it produces** (`scoreV3`, and `score-ledger` on `main`):
- `digests`, `lessons` and `proposals`. Proposals are listed, never applied.
- `referenceClasses`: per class, the forecasts, the verified outcomes, the PASS rate, the Brier score and the lessons. Once a class has at least 5 resolved cases, its rate can become a baseline fixed in advance; that step is not built yet.
- `knowledgeDebt`: resolved forecasts that have no lesson yet.

**Fail-closed:**
- an unknown class (`UNKNOWN_REFERENCE_CLASS`);
- a changed class (`IMMUTABLE_FIELD_CHANGED`);
- a lesson whose facts or resolution do not match, or whose chain is broken (`LESSON_INCONSISTENT`);
- a lesson added before its resolution (`LESSON_BEFORE_RESOLUTION`).

**Cannot do:**
- The digest reads the log as it is. It cannot prove where the log came from; the evidence URL and review do that, and artifact attestations would be the stronger, owner-decided step.
- A lesson's interpretation can still be wrong. It is approved by a human and corrected only by a new version.

## Policy v0.2 (EA-FL-001-D): witnesses from a protected main

Since 2026-12-01 the Gpie ruleset protects `main` (DESIGN-006 K14, resolved; [evidence](../../docs/evidence/gflo-pie-ruleset/2026-12-01/README.md)). A GIT_MERGE witness made after that is a merge that GitHub created under the rules, with a committer date GitHub set, so it can be VERIFIED. Witnesses made before it cannot.

- **Why not just switch v0.1.** `policy/forecast-policy-v0.1.json` is a single switch (`mainProtected`). Turning it on would also upgrade every earlier witness, so it stays unchanged and `false`.
- **What v0.2 records.** `policy/forecast-policy-v0.2.json` has two fields:
  - `mainProtectedSince: 2026-12-01T11:50:13Z`: the last change to the ruleset, so its current configuration applies from then at the latest;
  - `protectedBaseCommit: eabb01c`: main's head at that time. The first rule-suite evaluation on `main`, at 13:09:41Z, has `before_sha` `eabb01c`.
- **The rule.** A GIT_MERGE witness is VERIFIED only if both hold:
  - its merge commit is on `main`'s first-parent line strictly after `protectedBaseCommit`;
  - its date is not before `mainProtectedSince`.

  Every other witness stays REPORTED_ONLY.
- **Who checks what.**
  - `score-ledger` reads the first-parent line from git (`protectedMerges` in `src/git-witness.cjs`). It stops with `BASE_NOT_ON_MAIN` if the base is not on that line.
  - The scorer reads no history. It grades a witness VERIFIED only if the caller names it, so a direct `scoreV2` or `scoreV3` call under v0.2 without that set grades nothing VERIFIED.
- **What is unchanged.** `score-ledger` now uses v0.2 by default. Policy v0.1, and the behaviour of v0.1–v0.3 under it, are unchanged.
- **If the protection changes.** If it is weakened or removed, the policy must be replaced through a reviewed pull request before any later witness is scored. Nothing detects this automatically; EA-01 (gflo-ea) can check it with a `branchProtected` claim.

On 2026-12-01 the commits after the base are `8417b07` (#41) and `da456f6` (#42). Both were created by GitHub, and both have a passing rule-suite evaluation.

## Known limitations (v0.1)

Read these before relying on a v0.1 score. They still describe `score()`, which is unchanged. v0.2 (`scoreV2`, above) addresses A–C as far as code can; D is an owner decision.

- **A. A commitment is not a timestamp.**
  - `commitmentHash` binds the content of a record, not its time. It does not show that the forecast was made before the outcome was known.
  - Showing that needs an outside witness, for example a commit merged into a `main` that cannot be rewritten, or a transparency-log entry. v0.1 has none.
  - A witness only shows that the forecast existed by a given time. It does not show that the forecaster could not see the outcome earlier, so the resolution rule must name an outcome the forecaster cannot observe.
  - **Status 2026-12-01:** with `main` protected and policy v0.2 (above), a forecast merged after the protected base has a VERIFIED witness. Earlier witnesses stay REPORTED_ONLY.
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
  - **Status 2026-12-01: met.** The owner made these changes; the ruleset was last updated at 11:50:13Z. Five rules are in effect on `main`: no deletion, no force-push, pull requests merged by merge commit only, Copilot review, and the required, strict `ea-isolation-guard` check. Nobody is on the bypass list ([evidence](../../docs/evidence/gflo-pie-ruleset/2026-12-01/README.md)). By the owner's record, the SA-TEST-01 controls (PR #39 positive, PR #40 negative, both closed unmerged) saw the check pass and block.

## Run

```
cd ea/forecast-calibration
node --test
```

**Schema ↔ scorer.** The schema and the scorer are two implementations of one rule set, so they are tested against one corpus per version. CI runs the scorers over `test/fixtures/conformance-v0.1.json`, `conformance-v0.2.json` and `conformance-v0.3.json`. The schema side needs a validator library, which this package does not install, so it is checked outside CI: on 2026-11-30 all 81 v0.1 cases, all 64 v0.2 cases and all 71 v0.3 cases matched with Ajv 8.17.1 (draft 2020-12) and ajv-formats 3.0.1. Rules across records (chain, witness timing, time order) are not schema rules; `test/scorer-v2.test.cjs` covers them. On a schema change, re-run that cross-check and add the case that motivated the change to the corpus.

CI:
- `.github/workflows/ea-forecast-calibration.yml` runs all tests on Node 22.23.3 and 24.22.3. It triggers only when `ea/**`, that workflow or `tests-redteam5b/pilot/evidence-checker.cjs` changes.
- `.github/workflows/ea-isolation-guard.yml` runs only the isolation test (job `ea-isolation-guard`, Node 22.23.3). It has no path filter and runs on every pull request and every push to `main`.
