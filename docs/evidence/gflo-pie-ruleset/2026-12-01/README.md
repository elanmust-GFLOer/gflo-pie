# gflo-pie main branch rules: read-only export (2026-12-01)

**Scope:** which rules apply to `main` in `elanmust-GFLOer/gflo-pie`, and how the "Gpie" ruleset is configured.
**Method:** GitHub REST `GET` only, with the session's `gh` login; nothing was written.
**Read at:** 2026-12-01T14:40:51Z to 14:40:53Z (UTC).
**Status:** evidence for DESIGN-006 K14 and for the owner's assurance check SA-01. It does not close SA-01; that is the owner's decision.

| File | Request | sha256 |
|---|---|---|
| [gpie-ruleset.json](./gpie-ruleset.json) | `GET /repos/elanmust-GFLOer/gflo-pie/rulesets/18812481` | `bec22eb4139845aa70fb433f5894d34c69f4e839559d84b26cfc9a160ead19af` |
| [rules-branches-main.json](./rules-branches-main.json) | `GET /repos/elanmust-GFLOer/gflo-pie/rules/branches/main` | `81577f0228639fbcbae4f67d7452b2e112edec8a5ddee94146ad7f6b6bb4fa9c` |

The bodies are stored exactly as GitHub returned them ([sha256.txt](./sha256.txt)). A first export of the same ruleset, taken at about 14:25Z, was byte-identical. No e-mail address or credential-like string occurs in either file.

## What the export shows

**The "Gpie" ruleset (id 18812481):**
- `enforcement: active`, `target: branch`;
- `conditions.ref_name.include: ["~DEFAULT_BRANCH"]`, with no exclusions;
- `bypass_actors: []` and `current_user_can_bypass: never`: nobody is on the bypass list, and the reading account (the owner's) cannot bypass the rules. An admin can still edit or disable the ruleset itself, which would change `updated_at`;
- `updated_at: 2026-12-01T11:50:13.990Z`. This is the last change to the ruleset, so its current configuration has applied since then at the latest.

**Rules in effect on `main`:** five rules, all from this ruleset.

| Rule | Parameters |
|---|---|
| `deletion` | – |
| `non_fast_forward` | – |
| `pull_request` | `allowed_merge_methods: ["merge"]`, `required_approving_review_count: 0`, `required_review_thread_resolution: true`, `require_extra_approval_for_unattributed_changes: true` |
| `required_status_checks` | `ea-isolation-guard` (integration 15368, GitHub Actions), `strict_required_status_checks_policy: true` |
| `copilot_code_review` | `review_on_push: true`, `review_draft_pull_requests: true` |

The branch API (`GET /repos/…/branches/main`, read at the same time, not archived because it carries commit author data) reported `protected: true` at commit `8417b07`.

## Before

At 2026-12-01T10:47:17Z, EA-01 (gflo-ea, `corpus/fixtures`) recorded `GET /repos/…/rules/branches/main` as HTTP 200 with the body `[]`, sha256 `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945`.

So the change happened between 10:47:17Z and 11:50:13Z. That fits the owner's own record (Notion, GFLO-SA-CLOSE-01).

## What this does and does not show

- **Shown, from GitHub's own API:**
  - `main` cannot be deleted or force-pushed;
  - changes reach it through pull requests, merged with a merge commit only;
  - every pull request must pass `ea-isolation-guard` on a branch that is up to date with `main`;
  - no actor can bypass these rules.
- **Not tested: a direct push to `main`.** Trying one would be a write; it is the owner's test to run (SA-01).
  - **Addendum 2026-12-01:** the owner ran it at 17:47:25Z. GitHub rejected the push (rule suite 5491316693): the pull-request rule and the required `ea-isolation-guard` check both failed it. `main` did not change. See [sa-01-direct-push/](./sa-01-direct-push/README.md).
- **Not shown: anything about the period before 10:47:17Z or after 14:40:53Z.** A later change to the ruleset would update `updated_at`.

Pilot OFF · Base Sepolia BLOCK · Production NO-GO.
