# Dependency risk register v0.1: tests-v02 (PROPOSED)

**Status: PROPOSED.** Nothing in this register is accepted. Every entry stays `PENDING` until the owner records a decision. Under [`docs/HARDHAT-DEPENDENCY-REMEDIATION-GATE-V01.md`](../../HARDHAT-DEPENDENCY-REMEDIATION-GATE-V01.md), fixing a package and accepting its risk are both the owner's decisions. This change touches no dependency, lockfile or workflow.

**Why:** the release gate "Hardhat dependency acceptance passes on main" can never pass today. Two things block it:
- `pr14-dependency-audit.yml` runs only on pull requests and on an old remediation branch, never on `main`.
- It fails by design while any advisory is neither fixed nor accepted in an approved register.

This is the register draft that step needs.

## What was measured

| | |
|---|---|
| Tree | `tests-v02/` at `main` `e56ca9d` |
| Command | `npm audit --json --package-lock-only` (no install, no scripts), Node 22, npm 10.9.9 |
| When | 2026-12-03T21:00:37Z |
| Exit code | 1 |
| Result | 22 flagged package nodes (0 critical, 11 high, 2 moderate, 9 low) |

The 22 nodes break down as follows:
- **9 root-cause leaves.** These carry 33 distinct advisories in 34 entries; `ws` lists one advisory twice, once for each major line.
- **13 propagated nodes.** These close when their leaves close.

| File | What |
|---|---|
| [register.json](./register.json) | Per leaf:<br>• versions and dependents;<br>• advisories and npm's fix information;<br>• where the package runs;<br>• the reachability evidence and what is not demonstrated;<br>• the proposed decision, mitigation, owner, expiry and reopen conditions;<br>• an empty `decision`.<br>Also: the propagated nodes, the shared context and the what-if measurements. |
| [npm-audit-raw.json](./npm-audit-raw.json) | the raw `npm audit` output of the measurement above |
| [what-if-hardhat-2.30.0/](./what-if-hardhat-2.30.0/) | the manifest and audit of what-if W2 (see below); the manifest is named `package.what-if.json` so that no tool reads it as a real `package.json` |
| [sha256.txt](./sha256.txt) | sha256 of every file here |

Neither file contains an e-mail address or a credential-like string.

### Earlier counts, and why they differ

- **Remediation gate, 2026-10-21:** 20 nodes.
- **CI run [44414676600](https://github.com/elanmust-GFLOer/gflo-pie/actions/runs/44414676600), 2026-11-18:** 17 nodes. It measured the head of Dependabot PR #26, not `main`, so the numbers are not directly comparable.
- **Dependabot triage, 2026-12-01:** 24 alerts for `tests-v02`. Dependabot counts one alert per advisory and manifest; npm counts package nodes.
- **New since the triage:** `ws` GHSA-37g9-w4hg-h9qr, which also flags `ethers` and the two Hardhat ethers plugins as propagated nodes.

## The leaves and the proposal

| Leaf (installed) | Severity | Advisories | Runs in | Proposed decision |
|---|---|---|---|---|
| `undici` 5.29.0 | high | 16 | Hardhat's HTTP client. In CI no path runs it. On a developer machine, a failed `hardhat test` in a terminal asks api.github.com for new versions. | **fix by the Hardhat 2.30.0 upgrade** (interim bounds below) |
| `@fastify/busboy` 2.1.1 | high | 2 | undici's multipart parser; nothing in Hardhat parses multipart | **fix by the upgrade** |
| `adm-zip` 0.4.16 | high | 7 | Hardhat's compiler downloader only, which the `tests-v02` compiler override bypasses | **fix by the upgrade** |
| `uuid` 8.3.2 | moderate | 1 | Hardhat analytics only (off on CI, off without consent) | **fix by the upgrade** |
| `follow-redirects` 1.16.1 | high | 1 | solc-js `loadRemoteVersion()` only, never called | **fix in range** (1.16.3) |
| `ws` 8.21.1 and `hardhat > ws` 7.5.13 | high | 1 (2 entries) | ethers WebSocketProvider, and `hardhat node`; neither is used | **fix in range**: overrides to 8.23.1 and 7.5.14 |
| `serialize-javascript` 6.0.2 | high | 3 | Mocha `--parallel` only, never used | **bounded acceptance** (it stays after the upgrade) |
| `cookie` 0.4.2 | low | 1 | Hardhat's Sentry reporting only (off on CI, off without consent) | **bounded acceptance** |
| `elliptic` 6.6.1 | low | 1 | the ethers v5 packages inside Hardhat; the tests use ethers v6 | **bounded acceptance** |

Every reachability statement above is a **static reading** of the named source files. For each leaf, `register.json` lists:
- what was not demonstrated;
- which run would demonstrate it.

The proposed bounded acceptances share the following, all subject to the owner's decision:
- **Expiry:** 2027-03-31.
- **Threat model:**
  - Attacker-controlled input reaches the package on a developer machine or a CI runner.
  - No contract, deployment or chain transaction depends on it.
  - CI runners hold no secrets and only a `contents: read` token.
- **Reopen conditions,** for example:
  - an external network or `hardhat node`;
  - `--parallel`;
  - telemetry consent;
  - a real key;
  - removing the compiler override;
  - any Hardhat upgrade.

### What-if: the Hardhat 2.x upgrade the gate's §5 asks to assess

npm finds no fix while `tests-v02` pins `hardhat` to exactly `2.26.3`. Hardhat 2.30.0, on the same major line, depends on newer packages: `undici ^6.28.0`, `adm-zip ^0.6.0` and `mocha ^11.1.0`, and it no longer depends on `uuid`. Two lockfiles were generated with npm in a scratch directory and audited. Nothing was installed, compiled or run.

| | Change | Flagged nodes | Leaves left |
|---|---|---|---|
| now | none | 22 (11 high) | the nine above |
| W1 | `hardhat` 2.30.0 | 20 (5 high) | `serialize-javascript`, `ws`, `cookie`, `elliptic`, and new through Mocha 11: `diff`, `glob`, `minimatch` |
| W2 | W1 plus `ethers > ws` 8.23.1 and `hardhat > ws` 7.5.14 | 18 (1 high) | `serialize-javascript` (high), `glob` and `minimatch` (moderate), `diff`, `cookie` and `elliptic` (low) |

**W2 closes 29 of the 34 advisory entries:**
- `undici`: 16;
- `adm-zip`: 7;
- `@fastify/busboy`: 2;
- `ws`: 2;
- `uuid`: 1;
- `follow-redirects`: 1.

**Not known:** whether `tests-v02` compiles and passes under Hardhat 2.30.0, and whether the bytecode of the project contracts stays the same. The upgrade PR has to show this.

## Proposed next steps (each needs the owner's approval)

1. **The upgrade PR.** `hardhat` 2.26.3 → 2.30.0, the two `ws` overrides, and a lockfile regenerated by npm.
   - **Evidence**, the gate's §5 list:
     - `npm ci --ignore-scripts`, `npm ls --all`;
     - `npm audit --json` with its real exit code;
     - compile, and all tests;
     - a bytecode comparison of the project contracts.
     - The compiler stays the lockfile-bound solc-js 0.8.28, through the existing override.
   - **One more change in the same PR:** `pr14-dependency-audit.yml` checks `ws` 8.21.1 by name, so that check must be updated there too.
2. **Decisions on the bounded acceptances:**
   - `serialize-javascript`, `cookie` and `elliptic`;
   - after the upgrade, also `diff`, `glob` and `minimatch`, in a register v0.2.
3. **Only after the decisions:** a separate PR that runs `pr14-dependency-audit` on `main` (push and `workflow_dispatch`) and lets it accept exactly the approved, unexpired entries.

## How to decide

**For each entry, give one of these:**
- `APPROVED` or `REJECTED`;
- or ask for a change: the expiry, the mitigation, or the decision itself.

**How it is recorded:**
- The decisions go into a later, separate change.
- This PROPOSED version stays as it is, so the proposal and the decision can both be read later.
- A decision names who decided (`github:<login>`), when, and the expiry.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
