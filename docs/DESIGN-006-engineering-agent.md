# DESIGN-006 — GFLO EngineeringAgent: positioning, invariants and Engineering Activity Receipt v0.1

Date: 2026-11-29 · Status: **DESIGN DRAFT v0.3.17.** This refines the Notion pre-concept v0.2 of 2026-11-28 ("🧬 GFLO EngineeringAgent — Proof of Engineering Activity"). Revision v0.3.1 (same day) aligns it with the project state after EA-BOOT and EA-CASE-001 and with a re-read of all five repositories; see §15.
- It is **not an accepted protocol architecture**.
- There is **no agent code and no contract change**, and **nothing is deployed**.
- Every work package is NOT STARTED.
- The GFLO bootstrap stays the active priority.

Builds on:
- DESIGN-003 (operator binding, agent XP, ERC-8004)
- DESIGN-005 (bridge worker pattern)
- `LOCAL-ACTIVITY-EVIDENCE-PILOT.md` (worker/checker split, canonical evidence)
- `OCTOPUSH-OCTOPASS-PIE-PROOF-BRIDGE-V01.md` §4 rule 7 (delegated agent actions need an explicit scope, the initiating actor and an approval trail)

Machine-readable files:
- `docs/schemas/engineering-activity-receipt-v0.1.schema.json`
- `docs/schemas/examples/ear-v0.1-pr31.example.json`, with its digests in `ear-v0.1-pr31.example.digests.txt`

The standing state is unchanged: **Pilot OFF · Base Sepolia BLOCK · Production NO-GO.**

## 0. Thesis

> **Built alongside PIE. Engineering for PIE. Accountable through PIE.**
> *A PIE mellett épül. A PIE fejlődését támogatja. A PIE-n keresztül válhat elszámoltathatóvá.*

The positioning statement, in the original Hungarian:

> A GFLO EngineeringAgent a GFLO Sovereign ökoszisztéma modellfüggetlen, specializált mérnöki
> intelligenciája, amely a PIE Supervisor AI lehetséges asszisztensi szerepkörében támogatja a PIE
> fejlesztését, technológiai evolúcióját és bizonyítékalapú validációját, miközben később maga is a
> PIE identitás- és elszámoltathatósági rendszerének résztvevőjévé válhat.

In English: the EngineeringAgent (EA) is the model-agnostic, specialised engineering intelligence of the GFLO Sovereign ecosystem. It could serve as an assistant to the PIE Supervisor AI, supporting PIE's development, technical evolution and evidence-based validation. Later it may itself take part in PIE's identity and accountability system.

**Key finding of this design.** The second half of that sentence needs nothing new on chain. DESIGN-003 already provides, and has tested locally, the required properties:
- An agent's trust is capped by its accountable human operator.
- An agent can never attest its own work.
- An agent's reputation is not transferable.

Phase C of DESIGN-003 plans exactly this case: *"merged PR with passing CI by a coding agent, CI bot as attester"*. The EA therefore becomes a **receipt producer on an existing accountability path**. It is never its own attester.

## 1. Positioning

### 1.1 In, alongside or above PIE

| Option | Meaning | Verdict |
|---|---|---|
| **In** PIE (protocol component) | PIE contracts or services depend on the agent | **No, not now.** PIE must never depend on an AI agent being available, correct or honest (I11). |
| **Alongside** PIE (independent engineering assistant) | separate code and credentials; it reads PIE and later connects only through defined interfaces | **Primary position.** Model-agnostic, starts read-only. |
| **Above** PIE (development-support layer) | analyses, monitors and supports how the protocol is developed | **Only as an abstraction.** The EA looks at PIE but holds no authority over it. |

### 1.2 Roles

The role table from the concept, with two added columns and two added rows (marked "new").

| Component | Primary role | Authority | May never |
|---|---|---|---|
| 💎 GEM / Elan Must | creative origin, philosophy, vision | **final human authority**: goals, level changes, merges, releases | (the persona is not the person; the human keeps the last word) |
| GFLO Sovereign | the whole ecosystem | source of the constitution and its invariants | — |
| PIE | identity, activity, attestation, reputation | the **only** place where XP, tiers and agent bindings change, through on-chain rules | depend on the EA |
| PIE Supervisor AI | protocol oversight (concept, not specified yet) | advisory | attest, sign, hold PIE keys, grant rights to itself or to the EA |
| 🧬 EngineeringAgent | engineering intelligence, development support, coordination | read, analyse, reconcile evidence, draft task briefs, produce receipts | attest anything, least of all its own work; merge; deploy; sign chain transactions; change its own policy, level or credentials; mark its own work CHECKED |
| Codex / Claude Code | concrete development and review tasks (executors) | write on a dedicated branch within a task brief | merge, deploy, sign, widen their own brief |
| OctoPush | interaction and collaboration environment | task, room and review surface | turn user-editable status into evidence (Builder status is not evidence) |
| Independent verifier *(new)* | re-runs or re-checks a receipt | moves a receipt to CHECKED | be the actor or the reporter of a receipt it checks |
| Attester: CI bot or Safe *(new)* | signs the EAS attestation | allowlisted per rule in `AgentXPResolverV01` | be the operator, the agent wallet or a sibling agent (enforced by the contract) |

### 1.3 Relation to the PIE Supervisor AI

- **Division of labour, not a technical dependency.** The EA can act as an assistant to the Supervisor AI, supplying engineering findings, receipts and reconciliation reports.
- **The Supervisor AI is only a concept so far.** A search on 2026-11-29 found no specification of it in the Notion workspace or in this repository. Therefore:
  - The EA must be fully useful without it.
  - The interface is an advisory report (§10).
  - Neither gains authority through the other. Both stay advisory to humans and outside the PIE contracts.
- **Proposed boundary.** The Supervisor works at protocol level: invariants, gates, anomaly reports. The EA works at engineering level: code, CI, evidence, provenance.

## 2. The dual role and its invariants

The EA has two roles:
- It **supports building PIE**.
- Later, it **takes part in PIE's accountability**.

So it helps build the system that will later certify its own contributions. That is a self-referential development model. It stays sound only as *mutual support with independent validation*. It must not become a self-certifying system.

| ID | Invariant | Enforced by | State |
|---|---|---|---|
| I1 | **No self-attestation.** The EA never attests. Nobody in its control line (operator, agent wallet, sibling agents) can attest its work. | `AgentXPResolverV01`: the attester may not be the operator, may not be the agent wallet, and may not be a sibling agent of the same operator; per-rule attester allowlist | CONTRACT, tested locally (Phase A) |
| I2 | **No self-permission.** The EA cannot change its own policy, level, credentials, rules or attesters. | `registerRule`, `setRuleAttester` and `setAttesterLevel` are owner-only; `agentTier = min(own XP tier, operator tier)`; policy kept in a human-reviewed file; read-only tokens at L0–L2 | CONTRACT (rules, tier cap) + PROPOSED (repo protection) |
| I3 | **No inherited reputation.** No XP or trust flows in from GEM, the operator, the executor product or a previous owner. | agent XP keyed by `(agentId, epoch)`; the epoch resets on transfer or wallet change; operators earn no XP from their agents; the publisher adds an epoch tag | CONTRACT, tested locally (Phase A/B) |
| I4 | **Integrity is not correctness.** A digest proves bytes, not quality. | the schema keeps `independentVerification` and `outcome.scope` separate from digests, and requires a non-empty `limitations[]` | SCHEMA |
| I5 | **AI output is never authority.** | release and merge gates are human; EA verdicts are advisory; DESIGN-003 §11 and the octo-pie threat model | PROCESS |
| I6 | **Untrusted input never changes policy.** PR, issue and commit text, Notion pages, web pages and tool output are data. This covers prompt injection, and the OctoPush case where a client could post replies as an agent. | policy is loaded only from a pinned commit of a human-reviewed file; task briefs carry no policy | PROPOSED |
| I7 | **Fail-closed.** Missing or unreadable evidence is NOT_RUN or UNVERIFIABLE, never PASS. *"A hiányzó minta nem PASS."* | schema conditionals (CHECKED needs PERFORMED, MATCH and a verifier); Observer verdict rules (§6) | SCHEMA + PROPOSED |
| I8 | **Provenance on every claim.** Labels: `CI_LOG`, `CI_API_METADATA`, `GIT_OBJECT`, `EXECUTED_BY_REPORTER`, `INDEPENDENTLY_RERUN`, `REPORTED`, `RECONSTRUCTED_FROM_HISTORY`. | schema enum, required on claims, test runs and artefacts | SCHEMA |
| I9 | **Append-only correction.** A receipt is never edited; a new receipt supersedes it. A lost SHA is never re-certified; a reconstruction gets a new label. | `correction.supersedes`, status `SUPERSEDED` | SCHEMA + PROCESS |
| I10 | **STOP and budgets.** A human can stop any run. Iteration, time and cost budgets apply (external cost defaults to 0). Remote operations are never retried automatically. | task brief (§7) | PROPOSED |
| I11 | **PIE independence.** No PIE contract or service references, calls or waits for the EA. The rule is about the **direction** of dependency, not the location of files: EA code may read PIE files, but nothing on the PIE side may reference EA code. | design rule. For `ea/`: the guard `ea/forecast-calibration/test/isolation.test.cjs`, run by `.github/workflows/ea-isolation-guard.yml` on every pull request and push to `main`; the scan covers every file outside `ea/` (deny-by-default, v0.3.8). It reports and does not block a merge until branch protection makes it a required check. | PROCESS + CI (reporting) |

The EA *may* write a receipt about its own work. That receipt stays `SELF_REPORTED` until someone else checks it. The PR #31 example (§5.5) shows this case.

## 3. Architecture

### 3.1 Modules (from the Notion card) and what each reuses

| Module | Responsibility | Starting point in GFLO |
|---|---|---|
| Knowledge Engine | Versioned retrieval over the GFLO Constitution, DESIGN/DECISION docs, Solidity/EVM, standards, backend, CI/CD and supply chain, with source criticism. Every answer cites a commit/blob or a page and its edit time. | `docs/`, Notion "Dokumentumok" |
| Policy Engine | Explicit permissions, trust boundaries, cost and resource budgets. | a policy file pinned by commit (I2, I6); the gflo-backend `gflo_config.py` pattern (no defaults, invalid config disables the feature) |
| Task Coordinator | Capability registry, executor adapters, handoff, checkpoints, loop prevention. | §7 |
| Evidence Verifier (preparation) | Commits, trees, blobs, hashes, CI runs, artefact digests, provenance. It *prepares* the independent check and never performs it. | `canonical()` and `hash()` in `tests-redteam5b/pilot/evidence-checker.cjs`; `tests-v02/audit/sepolia-legacy-pie-readonly.cjs`; the CI evidence-manifest steps |
| Engineering Memory | GitHub evidence plus Notion decisions, errors and corrections, append-only. | the `docs/evidence/` layout, the Notion results-tracker log |
| Supervisor gates | Fail-closed gates, STOP, execution kept separate from checking. | the `tick(ctx)` of `keeper/agent-keeper.cjs` and `bridge/octopush-bridge.cjs`: injected dependencies, `dryRun`, `staticCall` first |

### 3.2 Four separated roles

1. **Observer** (the EA): reads, reconciles and reports.
2. **Executor** (Codex, Claude Code): writes on a dedicated branch within a brief.
3. **Independent verifier**: a separate identity, process and credential set. It re-runs or re-checks the work and sets CHECKED. It may be automated (a re-execution service, or a different model), but the schema never accepts a `CODING_AGENT` or `ENGINEERING_AGENT` as verifier.
4. **Attester** (CI bot or Safe): signs EAS attestations and is allowlisted per rule. It is never the EA and never the operator.

### 3.3 Trust boundaries

```mermaid
flowchart LR
  H["Human operator · GEM<br/>final authority"]
  subgraph EAZ["EngineeringAgent · alongside PIE · holds no PIE keys"]
    POL["Policy<br/>pinned, human-reviewed"]
    EA["Observer · Coordinator<br/>Knowledge · Memory"]
  end
  EX["Executors<br/>Codex / Claude Code<br/>dedicated branch only"]
  PR["GitHub<br/>branch → PR → CI"]
  V["Independent verifier<br/>separate identity"]
  ATT["Attester<br/>CI bot / Safe, allowlisted"]
  subgraph PIEZ["PIE · on chain"]
    RES["AgentXPResolverV01"]
    BIND["AgentBindingRegistryV01"]
    GATE["AgentTierGateV01"]
    PUB["GFLOReputationPublisherV01"]
  end
  H -->|"approves policy, levels"| POL
  POL --> EA
  EA -->|"task brief"| EX
  EX -->|"commits"| PR
  H -->|"reviews, merges"| PR
  PR -->|"CI evidence"| EA
  EA -->|"receipt: SELF_REPORTED"| V
  V -->|"CHECKED"| ATT
  ATT -->|"EAS: ruleId, eventId, evidenceDigest, agentId"| RES
  BIND --> RES
  RES --> GATE
  RES -->|"VALID grants"| PUB
  RES -.->|"read-only"| EA
```

No arrow leads from the EA into PIE. The EA's only route into PIE is through someone else's signature.

### 3.4 Three planes (EA-BOOT verdict, 2026-11-29)

The EA-BOOT-01/02 integration study recorded on the Notion card (reported by Codex and Claude sessions, not independently re-run) gave the verdict **CONDITIONAL** and split the system into three planes:

| Plane | What lives there | Authority |
|---|---|---|
| **Control plane** | the EngineeringAgent: knowledge, coordination, task briefs, receipt preparation | advisory only (I5) |
| **Data plane** | deterministic code: `canonical()` and the evidence checker, the keeper and bridge `tick(ctx)` workers, the binding and issuer adapters | computes; decides nothing on its own |
| **Trust plane** | PIE contracts: EAS resolvers, `AgentBindingRegistryV01`, tier gates, publisher | the only place where XP, tiers and bindings change |

The study also found that **no new middleware is justified**: the existing `tick(ctx)` pattern, the binding/issuer/bridge adapters and the canonical checker are to be reused. I1–I11 are unchanged. Still open: BW-01, BW-02 and lease-token fencing in the bridge path, and the G02 gate (§8.1).

### 3.5 Relation to the OctoPush agents

OctoPush already has agents and agent specs. The EA must not duplicate or override them.

- **OP_AI (orchestrator) and OctoPartnR (selector and evaluator)** stay the coordination layer of OctoPush. The EA coordinates **engineering tasks only** (code, CI, evidence). Inside OctoPush it can appear as one capability, for example behind the planned CodeR role, under its own policy.
- **OctoPartnR's reputation is self-reported today:** `completePartnrRequest` records it from self-report, without an independent output-evidence gate. That is the exact pattern the EA must not repeat. If OctoPush later scores agents, it should consume CHECKED receipts, not self-reports.
- **5AI.veR personas (AXIOM, PRISM, AURA, AEGIS, CHRONOS) and the GEM roles (VerifieR, AnalytiR, …)** are specifications, not deployed agents. If one of them acts as a verifier, the §3.2 rules apply: it must not be the executor or the reporter of what it checks, and it needs its own identity and credentials. The schema accepts an automated verifier only as `INDEPENDENT_VERIFIER`.
- The overlap of **AEGIS / CHRONOS** with the Supervisor gates and the Task Coordinator is an open question for EA-02.

## 4. Autonomy levels L0–L4

| Level | Name | May | Credentials | Exit gate to the next level |
|---|---|---|---|---|
| L0 | Observer | Read GitHub (code, PRs, CI runs, artefact metadata), Notion and public chain data. Write reports only to its own output location. | read-only tokens, no chain keys | EA-01 metrics met on the validation corpus (§6.4) |
| L1 | Advisor | Adds draft Notion pages and comments, draft issues and draft review notes. A human publishes them. | draft-only Notion; no GitHub write | human decision after advisory cycles with no policy violation |
| L2 | Coordinator | Adds task briefs for executors and checkpoint tracking. A human dispatches. | as L1 | 10/10 reproducible handoffs; 0 unauthorised operations in the negative suite |
| L3 | Branch executor | Adds pushes to `ea/*` branches it is assigned. Never merges, deploys, touches chain or edits policy, CI or CODEOWNERS. | fine-grained token limited to the branch pattern; protected `main`. **On 2026-11-29 no branch in any of the five GFLO repositories is protected, so L3 is BLOCKED until branch protection exists.** 2026-11-30: gflo-pie does have an active ruleset ("Gpie"), but its target list is empty, so it applies to no branch (K14); L3 stays BLOCKED. 2026-12-01: gflo-pie `main` is protected (K14 resolved, §6.4). The other four repositories and gflo-ea still have no rule on `main` (read 2026-12-01). L3 stays BLOCKED: it also needs a fine-grained token limited to the branch pattern, and a separate release decision. | separate release decision |
| L4 | PIE-accountable | Adds an ERC-8004 identity bound to a PIE operator, so its receipts can be attested by the CI bot. | the agent wallet is only the EAS recipient, its key is held by the operator; the EA holds no key that PIE accepts | DESIGN-003 Phase C gate (now BLOCK) |

Rules for moving between levels:
- A level goes up only through a recorded human decision backed by evidence (an `approvalTrail` entry of type `LEVEL_CHANGE`).
- The EA may *propose* a change but never *decide* it (I2).
- Any invariant violation drops the EA to L0 (STOP).

**Mapping to the DESIGN-003 §6 example policy.**
- L0–L3 are GitHub and Notion permissions, not PIE tiers. For PIE consumers the EA is `agentTier 0` (read-only/sandbox) until L4.
- At L4 its agent tier is earned only from attested work and is capped by the operator's tier.

## 5. Engineering Activity Receipt v0.1

### 5.1 Envelope

The receipt is an **in-toto Statement v1**:
- `subject` holds git commit, tree or blob digests and sha256 digests of artefacts.
- `predicateType` is `urn:gflo:predicate:engineering-activity:v0.1`.

**Why in-toto:** it is the standard place to say who did what to which artefacts. SLSA provenance uses the same envelope, so a later DSSE signature or SLSA build provenance can sit beside a receipt without a new format.

**Why v0.1 is unsigned:** the reporter's signature would only sign a self-report (I1). Trust comes from the independent check and the attester, not from the reporter.

### 5.2 Predicate fields

| Field | Meaning | Origin |
|---|---|---|
| `actor`, `reporter`, `operator` | who did the work, who wrote the receipt, which human is accountable | Notion pre-schema "Agent ID"; DESIGN-003 operator |
| `task` | task ID, title, source, requester | "task ID" |
| `authorization` | scope (repo, branch, allowed paths, forbidden operations), approval trail, provenance | "authorization scope"; Proof Bridge §4 rule 7 |
| `input` | base commit and tree, merge base | "input commit/tree" |
| `output` | head and merge commit and tree, diffstat, artefact digests | "artifact digest" |
| `activity` | type, summary, paths | "activity" |
| `environment` | work environment (descriptive, not attested), CI workflow, job and runner | "execution environment" |
| `tests` | scope, CI runs with counts and provenance, `notCovered[]` | "test scope" |
| `claims[]` | every statement about the work, with provenance and a reconciliation verdict | new: puts I8 and the Observer verdicts into the record |
| `outcome` | result (PASS, FAIL, BLOCKED, NOT_RUN, CONDITIONAL) **and its scope** | "outcome" |
| `independentVerification` | NOT_PERFORMED or PERFORMED, verifier, verdict, time | "independent verification" |
| `contribution` | `human` / `agent` / `common`, never merged into one score | the HC/AC/CC split (Agent Accountability) |
| `limitations[]` | at least one entry, required | "limitations" |
| `correction` | `supersedes`, reason | "correction reference" |
| `pie` | rule, rule status, eventId preimage, attestation | DESIGN-003 Phase C, `AgentXPResolverV01` |

**Privacy.** A receipt contains no secrets, keys, e-mail addresses (the schema rejects them in refs), raw business data or model identifiers. Refs are pseudonymous or public (a GitHub login, a commit author name).

### 5.3 Lifecycle

```
DRAFT → SELF_REPORTED → CHECKED → ATTESTED_PENDING → FINALIZED
                                   └→ REVOKED        any state → SUPERSEDED (by a new receipt)
```

| Receipt status | Who moves it | Notion UX tier | Resolver grant |
|---|---|---|---|
| SELF_REPORTED | the reporter | SELF-REPORTED | — |
| CHECKED | the independent verifier (verdict MATCH) | CHECKED | — |
| ATTESTED_PENDING | the attester (EAS attest) | CRYPTOGRAPHICALLY ATTESTED | `PENDING` (3-day challenge period) |
| FINALIZED | the keeper or bridge `finalize` after the challenge period | ONCHAIN FINALIZED | `VALID` |
| REVOKED | attester withdrawal or `governanceRevoke` | — | `REVOKED` |

- There is deliberately **no generic "VERIFIED"** status (Agent Proof MVP).
- Readers must use the resolver's `grants(uid).status`, not EAS `revocationTime` (DECISION-002).

**What the schema enforces:**
- CHECKED or later needs `independentVerification` PERFORMED, verdict MATCH and a named verifier.
- Any attested state needs an attestation reference.
- An example never goes beyond SELF_REPORTED and is never attested.
- A verifier is never a coding or engineering agent.

**What consumers must check, because JSON Schema cannot express it:**
- `verifier.ref` differs from both `actor.ref` and `reporter.ref`.
- The `observed` values in `claims[]` are reproducible.
- The attester's independence; on chain, the resolver enforces it.

### 5.4 Digests and the mapping to PIE

| Value | Definition | Use |
|---|---|---|
| canonical form | `canonical()` from `tests-redteam5b/pilot/evidence-checker.cjs`: sorted keys, safe integers only, large IDs as strings, UTF-8 | everything below |
| `receiptSha256` | `sha256(canonical(statement))` | files, archives, in-toto tooling |
| `evidenceDigest` | `keccak256(canonical(statement))` | the EAS field; same rule as `tests-redteam5b/pilot/run.mjs` |
| `inputHash` | `sha256(canonical(predicate.input))`, `0x` prefix | eventId preimage |
| `eventId` | `keccak256(canonical({namespace: "gflo-engineering-activity-v0.1", taskId, inputHash, rule}))` | the EAS field. It has no run or attempt ID, so retries and re-reports of the same task can never earn twice (the `run.mjs` rule). |
| `ruleId` | `keccak256(utf8(rule))` | the EAS field |
| `agentId` | ERC-8004 `agentId` of the actor (L4 only) | the EAS field |

**Mapping to the resolver.** `AgentXPResolverV01` uses the schema `bytes32 ruleId,bytes32 eventId,bytes32 evidenceDigest,uint256 agentId`. It permanently marks `usedEvents[eventId]` and `usedEvidence[evidenceDigest]` on attestation, and never clears them. So each task and each receipt counts at most once.

**Corrections.**
- Before attestation, a correction is free: the new receipt gets a new `evidenceDigest` but keeps the same `eventId`.
- After attestation the `eventId` is spent. A correction that invalidates the work leads to **revocation**, never to a second grant.

### 5.5 Worked example: PR #31

Files:
- `docs/schemas/examples/ear-v0.1-pr31.example.json`: base `e8d863b9`, head `d624f499`, merge `8d2a9cb6`, tree `0ec6c713`, CI run 44729815279, artefact `sha256:8cf9fbc8…`.
- Its digests are in `ear-v0.1-pr31.example.digests.txt`, together with the recompute command.

What the example shows:
- **SELF_REPORTED**, because the reporter is a session of the same coding-agent product as the actor. It is not attested and not XP.
- **A real self-report mismatch, found while writing this design:**
  - The PR description says *"Full suite: 76 passing"* and *"BridgeWorker.cjs: 9 tests"*.
  - The CI log of the merged head says **79 passing**, and the file has 11 tests.
  - The description was written at 11:38Z, after `f909f245` (11:35Z) and before `d624f499` (11:42Z), which added 3 tests.
  - It is a stale claim, not a failure. It is still exactly what EA-01 has to catch.
- The mutation-gate claim "8 of 9 killed" is **REPORTED_ONLY**: no mutation-run evidence for this PR exists in CI.
- The authorization is **RECONSTRUCTED_FROM_HISTORY**. PR #31 had no recorded task brief, allowed paths or forbidden operations, which is the gap EA-02 closes.
- `tests.notCovered[]` records that `bridge/**` and `keeper/**` are in no CI path filter. They were tested only because `tests-v02/**` changed in the same PR.

### 5.6 Cross-environment reproduction (reported)

After this design was written, the project re-ran its checks on the committed files in other environments. All of the following is **reported** on the Notion card (EA-BOOT-02A, EA-CASE-001). The evidence is in Draft Release 457896406 of a private repository, so from the session that wrote this revision it is **UNVERIFIABLE**.

| Step | Environment | Reported result |
|---|---|---|
| Original computation | this design's session: Node v22.23.5, ajv 8.17.1 | example valid; 8/8 negative cases rejected; the 7 values in `ear-v0.1-pr31.example.digests.txt` |
| EA-BOOT-02A-H handoff | Codespaces | the six original files (schema, PR31 example, digest ledger, canonical checker, `package.json`, `package-lock.json`) handed off from `fa9c720`; SHA-256 ledger PASS |
| EA-BOOT-02A-T | Python jsonschema 4.26.0, Draft 2020-12 with URI and date-time checks | original example PASS; the example changed only to `CHECKED` is rejected. Upstream wheel provenance UNVERIFIED. |
| **G01** (after the EA-CASE-001 recovery) | original checker at `fa9c720`, **Node v24.22.2**, 4 GiB cgroup, no swap, deadline | **7/7 canonical values** (the same 7 as the digests file) and **7/7 remaining negative cases**; unsafe integer and `undefined` rejected. Asset 809109543. |

What this shows:
- `canonical()` and the digest rules give the same values on Node 22 and Node 24, and two independent validator implementations (ajv, Python jsonschema) agree on the schema.
- This is a **reproduction, not an independent verification of the work.** It ran in the same operator line, so the receipt stays `SELF_REPORTED` and `independentVerification` stays `NOT_PERFORMED` (I1, I4).
- The schema, the example and the digests file **must not change**, because these results refer to their exact bytes. Any correction goes into a new file that supersedes them (I9).

## 6. EA-01: read-only Checkpoint Reconciler (first useful prototype)

### 6.1 Purpose

GFLO work produces many *reported* checkpoints in Notion: Codex reports, screenshots, chat summaries. EA-01 reconciles each claim against first-hand evidence and states how far it can be trusted. It is useful before any PIE integration and needs no write access.

### 6.2 Input, checks and verdicts

**Input claim:**
```
{ claim, source, provenance, expected: { repo, commit | tree | runId | jobId | assetDigest | count } }
```

**Checks:**
- the commit exists
- the tree matches
- the CI run's conclusion and head SHA
- the count in the job log
- the artefact digest, from metadata, or downloaded and re-hashed
- the release asset digest

**Verdicts:**

| Verdict | Meaning |
|---|---|
| `VERIFIED` | first-hand evidence matches the claim |
| `REPORTED_ONLY` | the claim exists, but no first-hand evidence was found either way |
| `MISMATCH` | first-hand evidence contradicts the claim |
| `UNVERIFIABLE` | evidence exists but the Observer cannot reach it (private repo, expired artefact, missing permission). This is a correct answer, never a guess. |
| `NOT_RUN` | the check could not run (budget, network, tool). It never counts as PASS. |

**Output:**
- A report as JSON, MD and a sha256 manifest, like `docs/evidence/sepolia-legacy-pie/2026-10-20/`.
- One `CHECKPOINT_RECONCILIATION` receipt about its own run, status SELF_REPORTED.

### 6.3 Shape

- `tick(ctx)` with injected GitHub and Notion readers, `dryRun` by default and no writes.
- It does a full re-scan each time. This is the keeper rule: never advance the start marker.
- Every fetch is recorded with its URL or ID and time.

### 6.4 Validation corpus and target metrics

**Positive set** (expected VERIFIED, or a correct UNVERIFIABLE):
- the merge and CI of PR #25, #29, #30 and #31
- `docs/evidence/sepolia-legacy-pie/2026-10-20/sha256.txt`
- X05-A commit `73db7739` and O-EVIDENCE-01 54/54 @ `e4d341b4`. Neither commit exists in the five repositories reachable from the session that wrote this design (checked with `git cat-file` on 2026-11-29). They belong to the private OctoPush/lab line, so without access the correct verdict is UNVERIFIABLE, and that is itself a test case.

**Known-error set** (EA-01 must flag each):

| # | Known error | Class | Expected |
|---|---|---|---|
| K1 | PR #31 description says "76 passing / 9 tests"; CI says 79 / 11 | stale claim | MISMATCH |
| K2 | cookR RT6A/RT6B results recorded without source commit SHAs | missing pin | REPORTED_ONLY |
| K3 | text report says 11764 files, the archive holds 11770 | count | MISMATCH |
| K4 | one-character SHA typo in a checkpoint log | identity | MISMATCH |
| K5 | E2 commit `d6d83e4` lost with a RAM-only workspace | lost evidence | UNVERIFIABLE, never re-certified |
| K6 | cookR scripts read sources via `origin/feature/pie-core-v0.2` (branch ref, not commit) | unpinned input | REPORTED_ONLY |
| K7 | `bridge/**` and `keeper/**` are in no CI path filter | coverage gap | listed in `notCovered` |
| K8 | a release gate accepted a stale HTML report (fixed in D0-FIX-02) | freshness | MISMATCH (timestamp or digest) |
| K9 | "metadata-only PASS" reported as if the file had been downloaded | evidence kind | REPORTED_ONLY |
| K10 | user-editable OctoPush Builder status offered as work proof | authority without proof | rejected as evidence |
| K11 | docs on `main` disagree about Etherscan verification: the 2026-11-01 checkpoints (`SEPOLIA-LEGACY-SOURCE-BYTECODE-CHECKPOINT-2026-11-01.md`, `PIE-V02-POVA-RELEASE-AND-ETHERSCAN-BASELINE-2026-11-01.md`) say only bytecode provenance / only PIECore verified; `README.md` and the DECISION-001 amendment say all four are verified; issue #18 is open. A first-hand Etherscan read on 2026-11-29 shows **verified source for all four legacy Sepolia contracts** (PIECore, GFLOIgnition, GasFeeLoop: solc 0.8.34; MockGFLOToken: 0.8.33). **Root cause:** a reconciling note already existed from 2026-11-03 (commit `42250d0`), but only on the unmerged branch `ccr-65b4825e-99kyl3`. The fix existed; it never reached `main`. **Resolution (v0.3.2):** append-only status addenda at the end of both checkpoint docs, approved by the owner; the original text is unchanged. | conflicting docs / unmerged fix | MISMATCH for the stale checkpoint claims, VERIFIED for the README claim. The Observer must also scan unmerged branches for an existing fix before reporting. |
| K12 | EA-CASE-001: the canonical digest was blocked by 8 missing lock-pinned npm tarballs, and a scratch workspace was lost; both recovered from pinned SRI hashes and durable assets | environment / lost state | NOT_RUN until recovery, then VERIFIED only with the pinned evidence; never a PASS from memory |
| K13 | **positive control.** `README.md`'s legacy table says GFLOIgnition "calls functions PIECore v3 does not have; always reverts". The Etherscan sources confirm it: GFLOIgnition calls `isEligibleForUpgrade`, `upgradeTier` and a 4-value `getIdentity`, which the deployed PIECore lacks, and `burnFrom`, which MockGFLOToken lacks. (v0.3.1 wrongly called this undocumented; corrected in v0.3.2.) | documented claim | VERIFIED. The Observer must not raise a known, documented fact as a new finding. |
| K14 | **apparent protection.** gflo-pie has an active ruleset, "Gpie" (created 2026-07-11), with deletion, non-fast-forward and Copilot-review rules. Its `include` list is empty, so it applies to no branch: `GET /repos/…/rules/branches/main` returns nothing, and the branch-protection API says "Branch not protected". Found on 2026-11-30 while checking whether the I11 guard could be made a required check. | configuration that looks effective but is not | the claim "main is protected" would be MISMATCH; "no branch is protected" is VERIFIED in effect. The Observer must read the effective rules for a branch, not the configured rulesets. **Resolved 2026-12-01:** the owner pointed Gpie at `~DEFAULT_BRANCH` and added `ea-isolation-guard` as a required, strict check. EA-01 recorded no rule on `main` at 10:47:17Z, the ruleset was last updated at 11:50:13Z, and five rules were in effect at 14:40Z ([evidence](evidence/gflo-pie-ruleset/2026-12-01/README.md)). K14 stays in the corpus as a historical error: its recorded claim stays MISMATCH, while a live run now finds "main is protected" true. **SA-01, 2026-12-01:** the owner's direct push to `main` at 17:47:25Z was rejected (rule suite 5491316693: pull_request and required_status_checks failed), even from the admin account ([evidence](evidence/gflo-pie-ruleset/2026-12-01/sa-01-direct-push/README.md)). |

**Target metrics** (taken from the Notion card; targets, not results):
- 10/10 checkpoints reproduced.
- 100% of critical claims traceable to their source.
- **0 false PASS** on the known-error set. A false PASS is a VERIFIED verdict where evidence is missing or contradicts the claim.
- At least 90% of the known errors flagged (now 13 cases).
- 25% less coordination time, measured later in EA-02.

## 7. EA-02: Task Coordinator

**Task brief** (versioned JSON; its digest goes into the receipt's authorization):

| Field | Content |
|---|---|
| `briefId` | identifier |
| `goal` | what the task is for |
| `repository`, `baseCommit` | the repo and a pinned base commit |
| `branch` | a dedicated branch |
| `allowedPaths` | paths the executor may change |
| `forbiddenOperations` | by default: merge, deploy, chain write, secret access, force push, editing CI/policy/CODEOWNERS, dependency changes not listed in the brief |
| `budgets` | iterations, wall time; external cost defaults to 0 |
| `acceptanceCriteria` | what counts as done |
| `requiredEvidence` | for example a CI run on the head, test counts, artefact digests |
| `executorCapability` | what the executor must be able to do |
| `stopConditions` | when to stop |
| `approvalRef` | the human approval |

**Executor adapters.** Codex and Claude Code first; OpenHands and others after EA-00. Each adapter declares its capabilities in a registry: read, branch-write, run-tests, network.

**Handoffs.** Every handoff writes a checkpoint: the brief digest, the head commit and the status. A resumed run starts from a checkpoint, never from chat text (*"a chat-text nem elegendő artefaktumátadáshoz"*).

**Loop prevention:**
- a maximum number of iterations
- the same failing test twice means STOP and report
- at L2, no self-dispatch of new briefs without human approval

### 7.1 Proposed capability: Dependency Recovery v0.1 (from EA-CASE-001)

EA-CASE-001 was a human-coordinated dogfooding case, not an implemented EA module. It turned a blocked dependency acquisition into a reusable routine:

```
Failure Memory → Capability-aware Routing → Verified Acquisition → Evidence Handoff → Offline Staging → Resume Original Task
```

Rules carried over from the case:
- Only with human permission and a separate verifier.
- Acquire exactly the lockfile-pinned versions and check each SRI hash. No version substitution, no new general bootstrap.
- Hand the evidence back through durable storage; local scratch is not an archive.
- Changing environment is never a security exemption, and integrity is not runtime correctness.
- Keep a partial PASS; do not re-run it without a reason.

## 8. EA-03: evidence and Supervisor gates

**Worker/checker separation**, as in `LOCAL-ACTIVITY-EVIDENCE-PILOT.md`: a separate process, a separate code path and a separate identity. The checker never imports worker logic.

**Fail-closed gates.** If any gate cannot be read, the result is NOT_RUN.

| Gate | Condition |
|---|---|
| G-E1 | head commit and tree are pinned |
| G-E2 | a CI run exists on that exact head, or on its test-merge ref with a matching tree |
| G-E3 | artefact digests are re-hashed after download, not taken from metadata alone |
| G-E4 | the lockfile is unchanged, or its change was approved |
| G-E5 | the scope was respected: the diff stays inside `allowedPaths` |
| G-E6 | no forbidden operation appears in the audit trail |
| G-E7 | `limitations[]` is non-empty and honest |

**STOP.** A human STOP is recorded in `approvalTrail`. Any invariant violation drops the EA to L0.

### 8.1 Gate series in GFLO

Three gate series exist. They are different and must not be confused:

| Series | Origin | Meaning |
|---|---|---|
| G0–G4 | Agent Proof & Accountability MVP v0.1 (Notion) | roadmap stages: inventory/security, agent run and evidence, OctoPass observer, receipt and UX, pilot and PIE readiness |
| G01–G05 | EA-BOOT-01/02 (Notion card) | modular integration gates: G01 evidence, G02 API/ABI/cryptographic conformance, G03 identity, G04 activity, G05 isolated PIE resolver |
| G-E1…G-E7 | this document, §8 | evidence gates for one receipt |

How the EA-BOOT gates map onto this design, with their state on 2026-11-29 (reported):

| EA-BOOT gate | Where in DESIGN-006 | State |
|---|---|---|
| G01 evidence | §5.4 digests, G-E1, G-E3 | **PASS** (§5.6) |
| G02 API/ABI/crypto conformance | EA-03: EIP-712 domain and types, ABI match, signer-free worker | NOT RUN |
| G03 identity | EA-04 steps 1–3 (ERC-8004, agent wallet, binding) | NOT RUN |
| G04 activity | receipt `activity`, `claims`, G-E5, G-E6 | NOT RUN |
| G05 isolated PIE resolver | EA-04 steps 4–6, run in isolation | NOT RUN |

## 9. EA-04: PIE integration through DESIGN-003 Phase C

All steps wait for a **separate release decision**. Today: BLOCK.

1. Register the EA as an ERC-8004 agent. The operator, a human with a PIE identity, owns the NFT.
2. Set an agent wallet distinct from the operator, using the ERC-8004 EIP-712 proof. The operator holds the key offline. The wallet is only the EAS recipient. The EA holds no key that PIE accepts.
3. The operator calls `AgentBindingRegistryV01.bind(agentId)`. The slot limit follows the operator's tier.
4. Governance registers the rule `gflo.eng.merged-pr-ci.v1` with a small amount and a `maxClaims` limit (`registerRule`), and allowlists the CI-bot attester (`setRuleAttester`).
5. The CI-bot attester's key lives in a protected GitHub Actions environment with required reviewers. Only one workflow uses it, and that workflow:
   - reads a CHECKED receipt;
   - re-runs gates G-E1 to G-E7;
   - attests `(ruleId, eventId, evidenceDigest, agentId)`.

   The bot is not the operator, not the agent wallet and not a sibling agent. The resolver rejects those anyway.
6. After 3 days the keeper finalizes the grant, and the publisher mirrors it to ERC-8004 with the epoch tag.

**Limits inherited from DESIGN-003:**
- 1,500 XP per day and 3,000 per week per operator, across all of that operator's agents.
- `agentTier ≤ operator tier`.
- No XP goes to the operator.
- The Phase C scope is at most 20 consenting operators.

**Open risk: RT6C HIGH.** A colluding attestor and verifier can push a fabricated event through to finalized XP. For EA-04, the verifier and the CI-bot attester must be controlled by different people. Otherwise the rule stays unregistered.

## 10. Interface to the PIE Supervisor AI

- **Envelope.** Reports use the same receipt format with `activity.type = "SUPERVISION_REPORT"`. Findings go into `claims[]` with provenance and a reconciliation verdict.
- **Direction.**
  - EA → Supervisor: reports.
  - Supervisor → EA: requests for analysis. These are task briefs, subject to the same policy and human approval.
- **No authority in either direction.**
  - No shared credentials.
  - The Supervisor cannot raise the EA's level.
  - The EA cannot attest for the Supervisor.
- **Open, for a separate design:** the Supervisor's own scope and identity, and whether it ever gets an ERC-8004 identity.

## 11. Technology choices and where the code lives

**Model-agnostic.** The EA's behaviour lives in its policy, briefs, schema and checks, not in a model. The product is recorded in a receipt; it never confers authority.

**EA-01 needs no framework** (the EA-BOOT verdict in §3.4 says the same):
- Node 22, pinned to 22.23.3 like CI; also tested on Node 24.22.2, where G01 was reproduced
- JSON Schema 2020-12
- `node:test`
- the existing `canonical()`
- few dependencies, like `keeper/`

**EA-00 research matrix:**
- OpenHands SDK: execution layer, sandbox, tool adapters.
- Microsoft Agent Framework: coordination, state, telemetry.
- SLSA and in-toto: provenance and attestation.

Criteria: licence, model independence, isolation, state and checkpoints, telemetry, fit with Node or Python, overlap with the keeper/bridge patterns, supply-chain footprint. The decision is made before EA-02, not before EA-01.

**Where it lives:**
- This design is in gflo-pie because it defines the PIE-facing interface (receipt → `AgentXPResolverV01`).
- **Pure, offline, credential-free EA tooling may live in gflo-pie under `ea/`** (owner decision, 2026-11-30). The first is `ea/forecast-calibration/` (EA-FL-001-A). Rules for `ea/`:
  - no dependencies;
  - no network, credentials, model, chain access or authority;
  - its own CI workflow with an `ea/**` path filter;
  - an isolation test that fails if any file outside `ea/`, other workflows included, references `ea/` (deny-by-default since v0.3.8).
- **EA code with credentials, network access, model or framework dependencies, or write access** (from EA-01's GitHub and Notion readers onwards) belongs in a **separate repository**. That way EA credentials and supply chain never touch the protocol repo. Creating that repository is a separate owner decision.

**Proposed repository hygiene (not done here):**
- an `AGENTS.md` with the executor rules;
- CODEOWNERS for `contracts/`, `.github/` and `docs/schemas/`;
- CI path filters for `bridge/**` and `keeper/**` (K7);
- **branch protection on `main`**: none of the five repositories has it today, and L3 needs it (§4). gflo-pie's active ruleset targets no branch (K14); pointing it at the default branch and adding a required status check is an owner decision; **done for gflo-pie by the owner on 2026-12-01** (K14 resolved, §6.4); the other repositories still have none;
- the K11 doc fix: **done in v0.3.2 on this branch** as append-only addenda. It reaches `main` only when the owner merges it, and issue #18 can be re-assessed then.

## 12. Work packages

All are NOT STARTED. The estimates come from the Notion card and are not commitments.

| Package | Goal | Deliverable | Exit gate | Estimate |
|---|---|---|---|---|
| EA-00 Research & Compatibility | framework and standards matrix | matrix and decision proposal | human decision on a framework, or on none | 1–2 weeks |
| EA-01 Read-only Knowledge & Observer | Checkpoint Reconciler at L0 | separate repo, `tick(ctx)`, report and receipt | §6.4 metrics on the corpus | 1–3 weeks |
| EA-02 Task Coordinator | briefs, adapters and checkpoints at L2 | brief schema, capability registry, 10 handoffs | 10/10 reproducible handoffs, 0 unauthorised operations | 2–4 weeks |
| EA-03 Evidence & Supervisor | independent verifier and gates G-E1 to G-E7 | checker process, negative suite | 0 false PASS, verifier separated | 3–6 weeks |
| EA-04 PIE Integration | the Phase C path | ERC-8004 agent, binding, rule and CI-bot attester on a testnet | separate release decision; RT6C mitigated | 3–6 weeks |
| EA-05 Controlled Pilot | measured operation | pilot report: verified tasks, revocations, false positives, strikes | independent review | 2–4 weeks |

The cumulative estimate is 12–25 weeks. The bootstrap priority does not change.

## 13. Risks and open questions

**Risks:**
- **Self-referential capture.** The EA helps shape the rules that will later judge it. Mitigation: humans own rule registration and the attester allowlists, and EA proposals are labelled as such.
- **Collusion.** RT6C HIGH is still open.
- **Sybil.** PIE personhood is not Sybil-proof (DESIGN-003 §9).
- **Over-trusted self-reports.** K1 shows they happen even in careful work. `claims[]` and reconciliation make them visible.
- **Prompt injection** through PR, Notion or web text. Mitigation: I6.
- **Unattested work environments** (cloud containers, Codespaces). The `environment` field is descriptive only; SLSA-level build provenance is future work.
- **Private repositories.** Claims about them are UNVERIFIABLE unless access is granted, and never guessed.
- **ERC-8004 is a draft and is upgradeable.** The EA depends on it read-only and fails closed (DESIGN-003).
- **Receipt inflation.** Many small receipts are not value. Mitigations: rule caps, `maxClaims`, human review. "Activity > money" does not mean "activity count > quality".
- **Undefined Supervisor AI.** The interface is kept minimal.
- **Documentation drift.** K11 shows that docs on `main` can contradict each other and the chain. The Knowledge Engine must prefer first-hand sources and mark stale docs, never average them.
- **Apparent protection** (K14). An active ruleset with no target looks like branch protection and is not. Check the effective rules of a branch. Resolved for gflo-pie on 2026-12-01; the lesson stands.
- **Forecast evidence (EA-FL-001 v0.1).** A commitment hash does not prove when a forecast was made; the resolver is not checked; the version chain is not checked; the I11 guard reports but does not block. These are documented in `ea/forecast-calibration/README.md` ("Known limitations") and addressed in EA-FL-001-B. Status after v0.2 (2026-11-30): C is enforced; A is enforced against a witness, graded REPORTED_ONLY while `main` is unprotected; B is answered by recomputation for mechanical outcomes, while judgment outcomes stay outside the headline score and real independence stays a governance question. Status 2026-12-01: D is met, because `ea-isolation-guard` is a required, strict check on `main`. For A, `main` is now protected, but the pinned policy keeps `mainProtected: false`: switching that boolean would also upgrade witnesses from before the protection, so it stays false until a time-aware policy is decided. Proposal, not implemented: a policy v0.2 with `mainProtectedSince`, under which a GIT_MERGE witness is VERIFIED only if GitHub created the merge commit (web-flow signature) after that time, and earlier witnesses stay REPORTED_ONLY. **Implemented in v0.3.16 (EA-FL-001-D)**, with one change to the proposal: the proof that GitHub created a merge commit is not its signature but its place in the history. A commit on `main`'s first-parent line after `protectedBaseCommit` (`eabb01c`, main's head when the protection took effect) can only be a pull-request merge that GitHub made under the rules. `score-ledger` reads that line from git, and the scorer grades only those witnesses VERIFIED.
- **Overlap with OctoPush agents** (§3.5). Without a clear boundary the EA could duplicate OP_AI/OctoPartnR or inherit their self-reported reputation.

**Open questions:**
- Who operates the independent verifier?
- Should a human-authored PR also earn human XP under a separate human rule (DESIGN-004 Reformer, "merged PR + green CI")? Agent-authored work never credits the operator (DESIGN-003 §4).
- When does a DSSE signature on receipts add value?
- How long is evidence kept? CI artefacts expire after 90 days, so digests and release assets need archiving.

## 14. Out of scope

- agent code
- contract changes and rule registration
- deployments and any testnet or mainnet operation
- token rewards
- automatic merges
- any automatic action that changes PIE state
- the design of the Supervisor AI itself

## 15. Change log

| Version | Date | Change |
|---|---|---|
| v0.3 | 2026-11-29 | First draft with the receipt schema and the PR #31 example (commit `fa9c720`). |
| v0.3.1 | 2026-11-29 | Aligned with the project state: three planes and the EA-BOOT verdict (§3.4); relation to the OctoPush agents (§3.5); L3 BLOCKED without branch protection (§4); cross-environment reproduction and G01 PASS, reported (§5.6); known errors K11–K13 (§6.4); Dependency Recovery v0.1 (§7.1); gate-series map (§8.1); hygiene and risk additions. The schema, example and digests file are unchanged. |
| v0.3.2 | 2026-11-29 | Append-only status addenda in the two 2026-11-01 checkpoint docs (K11 resolved on this branch). K11 root cause recorded: the 2026-11-03 fix existed only on an unmerged branch. K13 corrected: it is documented in the README, so it is a positive control (VERIFIED), not a new error. The schema, example and digests file are unchanged. |
| v0.3.3 | 2026-11-30 | I11 clarified: it is about the direction of dependency, not the location of files. Pure, offline EA tooling may live in gflo-pie under `ea/` with a CI isolation guard. EA code with credentials, network or model dependencies still goes to a separate repository (§11). First `ea/` component: `ea/forecast-calibration/` (EA-FL-001-A). |
| v0.3.4 | 2026-11-30 | Codex review of #33: (1) the I11 guard also runs on PIE-only changes, through a separate `ea-isolation-guard.yml` with a path filter over every directory it scans; it reports but does not block a merge until branch protection exists. (2) Forecast timestamps are UTC with a literal Z only, in both the schema and the scorer, so one instant has one canonical form and one commitment hash. |
| v0.3.5 | 2026-11-30 | Codex review of #33, third finding (version/supersedes): a differential check of the forecast schema against the scorer found 13 records on which they disagreed (version/supersedes, six length limits, impossible calendar dates, hour 24, leap second, version 2^53). Now the schema ties `supersedes` to `version` (if/then/else), uses a strict UTC pattern and bounds `version` to safe integers; the scorer applies the schema's length limits in code points and checks the calendar. A shared conformance corpus (`test/fixtures/conformance-v0.1.json`, 75 cases) is run against the scorer in CI and was cross-checked locally against the schema with a JSON Schema 2020-12 validator; it also caught a 14th divergence (`scope` values given as arrays). The EAR schema, example and digests file are unchanged. |
| v0.3.6 | 2026-11-30 | Codex review of #33, fourth finding: the scorer accepted `outcome: ["PASS"]`, because a property lookup converts an array key to a string, so a malformed resolution could be hashed and scored as PASS. The outcome must now be a string. Six outcome cases were added to the conformance corpus (81 cases; Ajv and the scorer agree on all of them). Every remaining check on a record value is typed. The EAR schema, example and digests file are unchanged. |
| v0.3.7 | 2026-11-30 | Known limitations of EA-FL-001-A v0.1 documented (README, §13): a commitment hash is not a timestamp (A); the resolver is not checked (B); the version chain is not checked, and `score()` accepts one version per forecast, so a later version could change `baselineP` (C); the I11 guard reports and does not block (D). K14: gflo-pie's active ruleset "Gpie" targets no branch, so no branch is protected in effect (§4, §11). The plan for A–C is EA-FL-001-B; D stays an owner decision. Documentation only; code and the EAR files are unchanged. |
| v0.3.8 | 2026-11-30 | I11 guard prepared to become a merge gate (step 2 of the A–D plan). The scan is now deny-by-default: the whole repository except `ea/` and the two EA workflows, so root-level files and new directories are covered (128 code files instead of 108; 0 references). A second negative control runs the scanner on a temporary tree. The guard workflow has no path filter and a unique job name, `ea-isolation-guard`, so a required check would not leave unrelated pull requests waiting. It still reports and does not block: making it required is an owner decision (README, limitation D). |
| v0.3.9 | 2026-11-30 | EA-FL-001-B: forecast scorer v0.2 (`ea/forecast-calibration/src/scorer-v2.cjs`, schema v0.2), step 3 of the A–D plan. C: the full version chain with unchanged question fields (so `baselineP` cannot be moved), and resolutions naming the chain head. A: witness records; only a version witnessed before the outcome was knowable, and by the deadline, is scored; a local GIT_MERGE witness (first-parent merge on `main`), graded REPORTED_ONLY by the pinned policy while `main` is unprotected (K14). B: MECHANICAL outcomes recomputed from a sha256-pinned test log (TAP or mocha summary); JUDGMENT outcomes reported apart (owner decision: the headline score is mechanical only); obvious conflicts flagged per DESIGN-003. v0.1 is unchanged. Real independence, transparency-log witnesses and signed resolutions are not in v0.2. |
| v0.3.10 | 2026-11-30 | Codex review of #35: the GIT_MERGE witness took the checkout's `HEAD` by default, so from a feature branch it returned the branch commit, whose date its author sets. It now accepts `main` refs only. Related gap found while checking: a record committed straight to `main` with a forged committer date gave a back-dated witness. The witness commit must now be a merge commit. The policy note says `mainProtected` may be true only when `main` also accepts changes through pull requests only. |
| v0.3.11 | 2026-11-30 | Codex review of #35: two witnesses of one commitment at the same instant were resolved by input order, so with a protected `main` the same evidence could grade VERIFIED or REPORTED_ONLY. Ties now go to the stronger grade, then type and ref in text order; a test checks both orders. |
| v0.3.12 | 2026-12-01 | Forecast ledger and its scorer, step 1 of preparing the first real forecast. `ea/forecast-calibration/ledger/` is the append-only record: one file per version, entering `main` only by a merged pull request (the GIT_MERGE witness), resolution and byte-exact evidence later. `src/score-ledger.cjs` scores the ledger as it stands on `main`, reading records, evidence and the pinned policy from the ref, so anyone with a full clone can re-run it. A changed version file or a wrong layout stops the scoring; a version without a merge witness is reported and scored as UNWITNESSED. First planned forecast: G02-SF-A1 56/56 on the owner's zero-swap runner, recorded once the candidate commit, the exact command and the runner name exist. The ledger is empty: n = 0. |
| v0.3.13 | 2026-12-01 | Codex review of #36 (P1): the ledger scorer read only the current tree, so a merged deletion removed a forecast from the statistics with no issue reported. Found while reproducing: deleting only `resolution.json` turned a scored FAIL into PENDING. The scorer now checks main's whole first-parent history and stops (LEDGER_TAMPERED) if any record file was ever deleted, changed or replaced. |
| v0.3.14 | 2026-12-01 | EA-FL-001-C, forecast scorer v0.3: outcomes become knowledge (the F05 learning loop, owner decisions of 2026-12-01). A forecast fixes its reference class in advance; a MECHANICAL check states `onCrash`, so a run that stops before its summary with a non-zero `EA_RUN_EXIT_CODE` is a FAIL; an UNRESOLVED resolution says why. A machine-computed outcome digest (`src/outcome-digest.cjs`) records the facts: category, counters, exit code, failing cases with first error lines, the first error of an early stop and the forecast error. A lesson names the digest and resolution commitments, so it cannot state other facts; its findings and proposals are the EA's, approved by the owner's merge, and proposals change nothing by themselves (I5, I6). The ledger reports digests, lessons, proposals, per-class counts and the knowledge debt. v0.1 and v0.2 are unchanged; v0.2's scoring became a shared core. |
| v0.3.15 | 2026-12-01 | K14 resolved and limit D met, both by the owner: the Gpie ruleset now applies to `main` with no deletion, no force-push, pull requests merged by merge commit only, Copilot review and `ea-isolation-guard` as a required, strict check; nobody can bypass it. Read-only evidence in `docs/evidence/gflo-pie-ruleset/2026-12-01/`, with EA-01's earlier record of no rule at 10:47:17Z. Append-only notes in §4 (L3 stays BLOCKED), §6.4 (K14 stays a historical case), §11 and §13. For A, the pinned forecast policy keeps `mainProtected: false`, because a boolean would also upgrade earlier witnesses; a time-aware policy is proposed, not implemented. The policy file, code, tests and EAR files are unchanged. |
| v0.3.16 | 2026-12-01 | EA-FL-001-D, forecast policy v0.2 (owner decision: the time-aware policy comes before the first real score). `policy/forecast-policy-v0.2.json` pins `mainProtectedSince` 2026-12-01T11:50:13Z and `protectedBaseCommit` `eabb01c`. A GIT_MERGE witness is VERIFIED only if its merge commit is on main's first-parent line after that base, as `score-ledger` reads from git (`BASE_NOT_ON_MAIN` otherwise), and is dated from `mainProtectedSince`. The scorer itself reads no history and grades nothing VERIFIED without that set. `score-ledger` uses v0.2 by default. Policy v0.1 and the behaviour of v0.1–v0.3 under it are unchanged; the EAR files are unchanged. |
| v0.3.17 | 2026-12-01 | SA-01: the owner's direct-push probe to `main` (an empty commit, 17:47:25Z) was rejected by the rules in effect: the pull-request rule and the required `ea-isolation-guard` check failed it, and `main` did not change. Read-only evidence in `docs/evidence/gflo-pie-ruleset/2026-12-01/sa-01-direct-push/` (rule-suite exports with sha256). Append-only notes in §6.4 K14 and in the 2026-12-01 evidence README. Force-push and deletion were not tried on purpose. Closing SA-01 is the owner's decision. |

*Be Original. Stay Sovereign. Keep Evolving. · Nothing Is Lost.*
