# GFLO DT-02 — 2026-12-15 checkpoint

Status: CANDIDATE FREEZE / INDEPENDENT REVIEW PENDING.
Baseline: `3814ad02ac1b212550ad6cea918580b24c2dfa0f`. Archival branch only; no candidate application, dependency upgrade, release or merge.

## Evidence references
| ID | Original archive | Bytes | SHA-256 | Local readback |
|---|---|---:|---|---|
| EL-039 (catalogue reference) | DT-02-A3-dependency-discovery-handoff.zip | 735800 | c403ecd8945b3564d19a69c277a8b2d382e323f889f8b43b62d59acff93b0b6f | 17/17 historical and 165/165 complete manifest |
| EL-040 (catalogue reference) | dt-02-b1a-delivery.tar.gz | 50735 | 87e2d75b631bf67ba3da4e86dfc8fbbec400dc1a445c052ad2f0a3bcd9f1d523 | 171/171 manifest |

Candidate patch SHA-256: e305c921dc47a353883457e308164e1a61b0b46ee7f308aa12af1ead3c153dea.

These are digest references to owner-provided archives, not attached binaries or proof of remote binary custody. Both archives were locally rehashed and their internal manifests verified. Raw evidence and candidate patch are deliberately not published in this public repository pending review.

## Engineering checkpoint
- A.1: dependency inventory, 3 lockfiles, 7 glob paths.
- A.2/A.3: discovery and integrity-verified handoff.
- B.1-A: local three-file candidate, no dependency change. Producer-reported 8/39 baseline versus 39/39 candidate verdicts, 12/12 unit tests, 8/8 mutation variants detected, I11 3/3. No independent execution claimed.
- Canonical A.2 finding IDs govern: G-01 early PASS; G-02 audit configuration; G-03 exit-code parsing. Candidate report interchanges G-02 and G-03; G-04 partly addressed.
- Remaining gate controls, complete Hardhat regression, original traps, independent review and GitHub CI are open. No legacy root removal authorized.
- Next: DT-02/B.2-A independent Codex review of frozen candidate; no merge or deployment authorized.

Pilot OFF / Base Sepolia BLOCK / Production NO-GO.

GFLO — FROM CONCEPT TO CONFORMANCE.
