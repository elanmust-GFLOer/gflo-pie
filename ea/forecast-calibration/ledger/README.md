# Forecast ledger (EA-FL-001)

This folder is the append-only record of real forecasts, their outcomes and what they taught. It is empty: no real forecast has been made yet (n = 0).

`src/score-ledger.cjs` scores the ledger as it stands on `main`, with scorer v0.3. Anyone with a full clone can re-run it and get the same report; that re-run is the independent check.

## Layout

```
ledger/<forecastId>/v<N>.json                  one file per forecast version (schema v0.3)
ledger/<forecastId>/resolution.json            the resolution, added after the outcome is known
ledger/<forecastId>/evidence/<sha256>.log      the evidence log, byte for byte; the name is the sha256 of its bytes
ledger/<forecastId>/lesson-v<N>.json           what the outcome taught, one file per lesson version
```

Any other file below a forecast folder stops the scoring (`LEDGER_LAYOUT`).

## Rules

1. **Append-only: no record file is ever edited or deleted.**
   - This covers every file below a forecast folder: versions, the resolution, evidence and lessons.
   - A change to a forecast is a new version file, `v2.json`, that names the commitment of `v1.json`. A correction of a lesson is `lesson-v2.json`, naming the commitment of `lesson-v1.json`.
   - The scorer checks main's whole first-parent history, not only the current tree. A record file that was ever deleted, changed or replaced stops the scoring (`LEDGER_TAMPERED`), so an unfavourable result cannot quietly disappear.
   - Top-level notes such as this README may change.
2. **Through a pull request only.**
   - A forecast enters `main` only by a merged pull request. The merge commit is its witness (GIT_MERGE, `src/git-witness.cjs`).
   - A file pushed straight to `main` has no witness: it is reported in `issues` and scored as `UNWITNESSED`.
3. **Merged before the outcome can be known.**
   - Only a version merged strictly before the resolution's `outcomeKnownAt`, and no later than the deadline, is scored.
   - For a test run, the outcome can be known as soon as the run starts. Merge the forecast first, then start the run.
4. **The class is fixed in advance.**
   - Every forecast names its `referenceClass` from `policy/reference-classes-v0.1.json`. The class never changes, so outcomes can be counted per class without choosing the class after the fact.
5. **Resolution and evidence later, in a separate pull request.**
   - `resolution.json` names the commitment of the last version (`forecastCommitment`). An UNRESOLVED resolution also says why (`unresolvedReason`): `RUN_NOT_STARTED`, `RUNNER_NOT_QUALIFIED`, `DEADLINE_PASSED` or `OTHER`.
   - The evidence log is committed byte for byte under `evidence/`. The scorer keys it by the sha256 of its bytes, not by its file name, and recomputes a MECHANICAL outcome from it.
6. **A lesson for every resolved forecast.**
   - The facts are computed by machine: `src/outcome-digest.cjs` reads the evidence for the summary counters, the exit code, the failing cases and their first error lines, and the first error of a run that stopped early. The report lists each digest with its `digestCommitment`.
   - The lesson names that commitment and the resolution's commitment, so it cannot state other facts. The scorer stops with `LESSON_INCONSISTENT` if it does.
   - The EA writes `findings` (what held, what failed and why) and `proposals` (a known-error case, a check rule, a capability, a test gap, a baseline). A proposal changes nothing by itself; applying one is a separate, reviewed pull request.
   - A lesson counts only when a merged pull request added it, which is the owner's approval. It must arrive with its resolution or later; earlier stops the scoring (`LESSON_BEFORE_RESOLUTION`). A lesson pushed straight to `main` is reported in `issues` and left out.
   - A resolved forecast without a lesson is listed in `knowledgeDebt`.
7. **Grade.**
   - While `policy/forecast-policy-v0.1.json` says `mainProtected: false`, every witness is `REPORTED_ONLY`.
   - The policy changes only through a reviewed pull request, and only when a ruleset on `main` forbids deletion and force-push and allows changes only through pull requests.
   - Since 2026-12-01 `main` is protected in this way (DESIGN-006 K14, resolved). But the v0.1 policy is a single boolean, and setting it to `true` would also upgrade witnesses from before the protection. So it stays `false` until a time-aware policy is decided (DESIGN-006 §13).
   - Policy v0.2 (`policy/forecast-policy-v0.2.json`, EA-FL-001-D) is that time-aware policy, and `score-ledger` uses it by default. A witness is VERIFIED only if its merge commit is on `main`'s first-parent line after `protectedBaseCommit` (`eabb01c`) and is dated from `mainProtectedSince` (2026-12-01T11:50:13Z). Earlier witnesses stay REPORTED_ONLY. A forecast merged now, such as G02-SF-A1, gets a VERIFIED witness.

## Run procedure for a MECHANICAL forecast

1. The forecast is merged first; record the merge commit.
2. Preflight on the runner: record the swap and cgroup limits. If the runner is not qualified, stop: the resolution is UNRESOLVED with `RUNNER_NOT_QUALIFIED`.
3. Run the pinned command and keep the whole log, then append the exit code as one line:
   ```
   <pinned command> 2>&1 | tee tests.log; echo "EA_RUN_EXIT_CODE=${PIPESTATUS[0]}" >> tests.log
   ```
   With `onCrash: "FAIL"`, a log without a summary but with a non-zero `EA_RUN_EXIT_CODE` is a FAIL; the first error line becomes knowledge. Without that line, the outcome stays UNVERIFIABLE.
4. Keep `tests.log` as the run's artifact. Its URL is the evidence `uri`; its sha256 is pinned in the resolution, and the bytes are committed under `evidence/`.
5. `outcomeKnownAt` is the time the run started.

## Score

A full clone is needed, because a shallow checkout has no merge history.

```
git fetch origin main
node ea/forecast-calibration/src/score-ledger.cjs --repo . --ref origin/main
```

The output holds:
- the ref and its commit;
- the witnesses, with the merge commit and its time;
- `issues`;
- the `scoreV3` report:
  - the score and every exclusion;
  - `digests` (the facts of every resolved forecast), `lessons` and `proposals`;
  - `referenceClasses` (per class: forecasts, verified outcomes, PASS rate, Brier, lessons);
  - `knowledgeDebt`.

The command exits non-zero on a layout, tamper, lesson or input error.

## First planned forecast (not recorded yet)

**G02-SF-A1:** all 56 regression cases of the pinned candidate pass on the first authorised run.
- Runner: the owner's Codespace or a self-hosted runner, with zero swap.
- Class: `first-run/never-executed/regression-suite`.
- Rule: MECHANICAL, `MOCHA_SUMMARY`, `expectedPass: 56`, `onCrash: "FAIL"`.
- If the run cannot start, or the runner fails its preflight, the outcome is UNRESOLVED, never FAIL.

The record will be added once these exist:
- the candidate as a commit in this repository, with parent `8d2a9cb`, whose tree is exactly `c7aa850…`;
- the exact command that runs the 56 cases;
- the runner's name.

The run itself needs a separate authorisation; G02 is NOT RUN.
