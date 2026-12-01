# Forecast ledger (EA-FL-001)

This folder is the append-only record of real forecasts. It is empty: no real forecast has been made yet (n = 0).

`src/score-ledger.cjs` scores the ledger as it stands on `main`. Anyone with a full clone can re-run it and get the same report; that re-run is the independent check.

## Layout

```
ledger/<forecastId>/v<N>.json                  one file per forecast version (schema v0.2)
ledger/<forecastId>/resolution.json            the resolution, added after the outcome is known
ledger/<forecastId>/evidence/<sha256>.log      the evidence log, byte for byte; the name is the sha256 of its bytes
```

Any other file below a forecast folder stops the scoring (`LEDGER_LAYOUT`).

## Rules

1. **Append-only: no record file is ever edited or deleted.**
   - This covers every file below a forecast folder: versions, the resolution and evidence.
   - A change to a forecast is a new version file, `v2.json`, that names the commitment of `v1.json`.
   - The scorer checks main's whole first-parent history, not only the current tree. A record file that was ever deleted, changed or replaced stops the scoring (`LEDGER_TAMPERED`), so an unfavourable result cannot quietly disappear.
   - Top-level notes such as this README may change.
2. **Through a pull request only.**
   - A forecast enters `main` only by a merged pull request. The merge commit is its witness (GIT_MERGE, `src/git-witness.cjs`).
   - A file pushed straight to `main` has no witness: it is reported in `issues` and scored as `UNWITNESSED`.
3. **Merged before the outcome can be known.**
   - Only a version merged strictly before the resolution's `outcomeKnownAt`, and no later than the deadline, is scored.
   - For a test run, the outcome can be known as soon as the run starts. Merge the forecast first, then start the run.
4. **Resolution and evidence later, in a separate pull request.**
   - `resolution.json` names the commitment of the last version (`forecastCommitment`).
   - The evidence log is committed byte for byte under `evidence/`. The scorer keys it by the sha256 of its bytes, not by its file name, and recomputes a MECHANICAL outcome from it.
5. **Grade.**
   - While `policy/forecast-policy-v0.1.json` says `mainProtected: false`, every witness is `REPORTED_ONLY`.
   - The policy changes only through a reviewed pull request, and only when a ruleset on `main` forbids deletion and force-push and allows changes only through pull requests.

## Run

A full clone is needed, because a shallow checkout has no merge history.

```
git fetch origin main
node ea/forecast-calibration/src/score-ledger.cjs --repo . --ref origin/main
```

The output holds:
- the ref and its commit;
- the witnesses, with the merge commit and its time;
- `issues`;
- the `scoreV2` report.

The command exits non-zero on a layout, tamper or input error.

## First planned forecast (not recorded yet)

**G02-SF-A1:** all 56 regression cases of the pinned candidate pass on the first authorised run.
- Runner: the owner's Codespace or a self-hosted runner, with zero swap.
- Rule: MECHANICAL, `MOCHA_SUMMARY`, `expectedPass: 56`.
- If the run cannot start, or the runner fails its preflight, the outcome is UNRESOLVED, never FAIL.

The record will be added once these exist:
- the candidate as a commit in this repository, with parent `8d2a9cb`, whose tree is exactly `c7aa850…`;
- the exact command that runs the 56 cases;
- the runner's name.

The run itself needs a separate authorisation; G02 is NOT RUN.
