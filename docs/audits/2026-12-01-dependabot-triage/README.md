# Dependabot triage, 2026-12-01

**What:** the 63 open Dependabot alerts of gflo-pie, mapped to the open Dependabot PRs (#26, #27, #28) and to the Hardhat dependency remediation gate ([`docs/HARDHAT-DEPENDENCY-REMEDIATION-GATE-V01.md`](../../HARDHAT-DEPENDENCY-REMEDIATION-GATE-V01.md)).
**Method:** read-only.
- `GET /repos/elanmust-GFLOer/gflo-pie/dependabot/alerts?state=open` was read at 2026-12-01T20:51:23Z.
- The lockfiles of `main` (`ac44937`) and of each PR head were read with `GET contents`.
- For every alert, a script checks whether any copy of the package in a lockfile is still inside the alert's vulnerable range.

**Status:** evidence and recommendations only. This changes no dependency. Fixing an alert, or accepting its risk, is the owner's decision under the remediation gate. Every exception needs an owner, a threat model, reachability, a mitigation and an expiry.

| File | What | sha256 |
|---|---|---|
| [dependabot-alerts-open.json](./dependabot-alerts-open.json) | the raw API response (63 alerts) | see [sha256.txt](./sha256.txt) |
| [triage.json](./triage.json) | per alert: severity, package, manifest, the version on `main`, and the PRs that fix it | see [sha256.txt](./sha256.txt) |

Neither file contains an e-mail address or a credential-like string.

## Summary

**All 63 alerts are `scope: development`.** None of them ships in a contract or touches the chain. They do run on developer machines and in CI.

| Manifest | Alerts | Critical / high / medium / low | Fixed by an open PR | Left after all three PRs | What uses it |
|---|---|---|---|---|---|
| `package-lock.json` (root) | 38 | 3 / 19 / 13 / 3 | 33 | 5: `adm-zip` ×4, `elliptic` ×1 | the legacy v3 Hardhat 3 tooling (`deploy_piecore.js`, `gflo-wallet.js`, `safe_send_gflo.js`, `hardhat.config.*`). **No CI workflow installs it.** |
| `tests-v02/package-lock.json` | 24 | 0 / 7 / 11 / 6 | 1 | 23 | the PIE v0.2 contract tests (Hardhat 2.26.3), under the remediation gate; `pie-v02-tests`, `pr14-dependency-audit` and `sepolia-legacy-pie-audit` install it |
| `tests-redteam5b/package-lock.json` | 1 | 0 / 1 / 0 / 0 | 1 | 0 | the RT5B tests |

### What each open Dependabot PR fixes

| PR | Alerts fixed | Critical | High | Note |
|---|---|---|---|---|
| #26 (npm_and_yarn group, three directories) | 35 | 3 | 18 | **Includes a major bump at the root.** `@nomicfoundation/hardhat-toolbox` goes from `^6.1.0` to `^7.0.0`, and the root lockfile drops from 571 to 135 packages (436 removed). Most of its fixes come from that removal, and no CI covers the root project. CI on the PR's 2026-11-18 head: `genesis-path` and `signed-evidence` pass; `dependency-acceptance` fails, by design of the gate. |
| #27 (handlebars 4.7.9 → 4.7.10) | 3 | 2 | 0 | Root lockfile only, a patch bump in place. |
| #28 (js-yaml) | 4 | 0 | 4 | Root lockfile only, patch bumps in place. |

The three PRs overlap, so together they fix **35**, not 42. All three predate the `main` protection of 2026-12-01. Before a merge, each must be brought up to date with `main` (strict required check) and must pass `ea-isolation-guard`.

### What no open PR fixes (28)

- **`tests-v02` (23):**
  - `undici` 5.29.0 (12 alerts);
  - `adm-zip` 0.4.16 (4);
  - `serialize-javascript` 6.0.2 (3);
  - `@fastify/busboy`, `uuid`, `cookie` and `elliptic` (1 each).

  These are the same leaf packages the remediation gate lists as OPEN in its §3 (2026-10-21). They come through Hardhat 2.26.3 and its Mocha.
- **Root (5):** `adm-zip` 0.4.16 (4) and `elliptic` 6.6.1 (1).

## Recommendations (owner decisions)

1. **Root (38 alerts; legacy tooling with wallet and deploy scripts, no CI coverage).** Decide whether the root Hardhat 3 project is still in use.
   - **If it is not:** archive it, as the unmerged branch `ccr-65b4825e-99kyl3` already started to do (`archive/legacy-v3/`), and remove the root `package.json` and `package-lock.json` from `main`. This closes all 38 alerts honestly and removes wallet and deploy scripts from the active tree.
   - **If it is:** #27 and #28 are minimal patch bumps (7 alerts). #26 needs a manual check of the root project first, because of the toolbox major bump. After that, two alerts are left at the root (`adm-zip`, `elliptic`).
2. **`tests-v02` (24 alerts).** Follow the gate's P1 item: a separate PR that evaluates the newest Hardhat 2.x and Mocha 11 for the open leaves.
   - The PR must carry `pr14-dependency-audit` evidence: a locked install, an audit with its real exit code, compile, and the 15 Genesis/Path tests.
   - If 2.x cannot close them, use bounded, owner-approved exceptions, or the separate Hardhat 3 migration workstream.
   - The G02-SF-A1 forecast is about its own candidate tree (`c7aa850`) and its own lockfile, so changes on `main` do not affect it.
3. **`tests-redteam5b` (1 alert).** #26 fixes it with a patch bump of `follow-redirects`.
4. **Ongoing.** A `.github/dependabot.yml` (weekly, grouped, with `github-actions` included) would keep the pinned action SHAs and these lockfiles current. Its PRs still go through the gate and the required checks.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
