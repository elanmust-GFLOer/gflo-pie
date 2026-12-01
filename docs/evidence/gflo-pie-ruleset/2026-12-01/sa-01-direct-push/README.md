# SA-01: direct push to gflo-pie main, rejected (2026-12-01)

**What:** the owner's assurance probe SA-01. The owner tried to push an empty commit straight to `main`.
**Result:** GitHub **rejected** the push; `main` did not change.
**Method:** GitHub REST `GET` only, with the session's `gh` login; nothing was written.
**Read at:** 2026-12-01T18:57:02Z to 18:57:03Z (UTC).
**Status:** evidence for the owner's check SA-01. Closing SA-01 is the owner's decision.

| File | Request | sha256 |
|---|---|---|
| [rule-suite-5491316693.json](./rule-suite-5491316693.json) | `GET /repos/elanmust-GFLOer/gflo-pie/rulesets/rule-suites/5491316693` | `475c45119f39414060df9494baf1dd062565e4a41feac1a30016bd839805e5e9` |
| [rule-suites-main.json](./rule-suites-main.json) | `GET /repos/elanmust-GFLOer/gflo-pie/rulesets/rule-suites?ref=refs%2Fheads%2Fmain&time_period=day` | `cba7198c0b322169139926c182c51385619c5faed00d43daaeade23f6ea53020` |

Both bodies are stored exactly as GitHub returned them ([sha256.txt](./sha256.txt)).
- The suite detail had already been read once, during the analysis before this export, and that first read was byte-identical.
- Neither file contains an e-mail address or a credential-like string.
- **GitHub keeps rule-suite history for about one month**, so these files are the lasting record.

## The rejected push

Rule suite `5491316693`:
- **Push:** at 2026-12-01T17:47:25Z, actor `elanmust-GFLOer` (the owner, a repository admin) pushed to
  `refs/heads/main`, moving it from `ac4493792608e6dea7fd4b971e140efff9823859` to
  `9ff912f36c1bc8a349823005810345bfdc236a3d`.
- **Result:** `fail`.

| Rule | Source | Result | Detail |
|---|---|---|---|
| `pull_request` | Gpie ruleset | **fail** | "Changes must be made through a pull request." |
| `required_status_checks` | Gpie ruleset | **fail** | "Required status check "ea-isolation-guard" is expected." |
| `non_fast_forward` | Gpie ruleset | pass | the push was a fast-forward, not a force-push |
| `deletion` | Gpie ruleset | pass | the push did not delete the branch |
| `secret_scanning` | repository push protection (not part of Gpie) | pass | no secret in the pushed commit |

**The probe commit** `9ff912f` ("SA-01 direct-push probe") was read with `GET /repos/…/git/commits/9ff912f…`. The raw body is not archived, because it carries the author's e-mail address.
- **Single parent:** `ac44937`, which was `main`'s head.
- **Empty:** its tree, `bbddb9ec9e6dc91290228d867690da989a1f695c`, is the tree of `ac44937`. It changes no file, as the probe instructions asked.
- **Not on main.** GitHub keeps it as an unreachable object. After the probe, `GET /repos/…/branches/main` still reports `ac44937`, `protected: true`.
- **Ruleset unchanged:** `updated_at` 2026-12-01T11:50:13.990Z, `bypass_actors` empty.

## The pushes before it

[rule-suites-main.json](./rule-suites-main.json) lists every rule evaluation on `main` that day.

| Suite | Pushed at | Result | Push |
|---|---|---|---|
| 5484383767 | 13:09:41Z | pass | `eabb01c → 8417b07`: merge of PR #41, the first evaluation on `main` |
| 5486946238 | 14:55:15Z | pass | `8417b07 → da456f6`: merge of PR #42 |
| 5488361852 | 15:49:51Z | pass | `da456f6 → ac44937`: merge of PR #43 |
| 5491316693 | 17:47:25Z | **fail** | `ac44937 → 9ff912f`: the SA-01 direct push |

## What this shows, and what it does not

- **Shown, from GitHub's own records:**
  - A direct push to `main` is rejected, even from the owner's admin account.
  - Two rules reject it independently: the pull-request rule and the required `ea-isolation-guard` check.
  - Pull-request merges pass the same rules.
- **Not tried, on purpose: a force-push and a branch deletion.** Each would be a write with a larger blast radius. The
  `non_fast_forward` and `deletion` rules are active in the ruleset export ([../README.md](../README.md)), and they
  were evaluated for this push, which was neither.
- **Not shown:** anything after 18:57:03Z. A later change to the ruleset would change its `updated_at`.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
