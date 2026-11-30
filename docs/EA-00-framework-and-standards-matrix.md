# EA-00 — Framework and standards matrix for the GFLO EngineeringAgent

Date: 2026-11-29 · Status: **RESEARCH v0.1.1, EA-00 started.** v0.1.1 (same day) adds the project's own findings: the EA-BOOT verdict, the second runtime, and the neighbours the project already names (§3.1).
- This is a recommendation, not a decision. A human decision is required (DESIGN-006 §12).
- No framework was installed, run or benchmarked here (NOT_RUN).
- Builds on DESIGN-006 §11 and §12.

**Method.**
- Desk research through web search on 2026-11-29, plus reading this repository.
- Every row links its sources in §8. Facts that come only from secondary pages, or from earlier knowledge that was not re-checked in this pass, are marked **†**.
- Licence statements are leads, not findings: adoption gate A1 (§6) requires reading the LICENSE file at a pinned commit.

## 1. What the EngineeringAgent needs from a framework

Requirements derived from DESIGN-006:

| ID | Requirement | Source in DESIGN-006 |
|---|---|---|
| R1 | Model independence: any model can sit behind the agent | §11, Notion concept |
| R2 | The framework holds no authority. Tools and permissions are explicit and denied by default. | I2, I5 |
| R3 | Isolation/sandbox for executor runs | L3, EA-03 |
| R4 | Durable state, checkpoints, resume (*"chat text is not artefact handover"*) | EA-02 §7 |
| R5 | An append-only event log usable as **input** to a receipt, never as proof on its own | I4, I8 |
| R6 | Human-in-the-loop: pause, approve, STOP | L1–L2, I10 |
| R7 | Language fit: Node 22 like `keeper/` and `bridge/`; Python acceptable in a separate repo | §11 |
| R8 | An OSI open-source licence for the core; no vendor terms of service on the core path | §11 |
| R9 | A small supply-chain footprint that fits GFLO's lockfile discipline | Security / CI gates |
| R10 | OpenTelemetry export, with no default telemetry egress to a vendor | I6, privacy |
| R11 | Interoperability: MCP (tools), A2A (agent-to-agent, for the Supervisor interface) | §10 |
| R12 | Stability: 1.0+ or LTS | — |

## 2. Agent frameworks

| Framework | Languages | Licence (lead) | Model independence | Isolation | Durable state / HITL | Interop | Maturity (2026-11) | Best EA role |
|---|---|---|---|---|---|---|---|---|
| **OpenHands Software Agent SDK** | Python | MIT (paper rev. Apr 2026; repo listing) | yes; the paper describes multi-LLM routing | local, Docker and remote workspaces; swapping one only changes the workspace argument | **event-sourced, append-only, immutable event log**; per-conversation persistence; deterministic replay and resume after a crash | MCP † | V1. The paper reports 61% fewer system-attributable failures than V0 over 15 days | **Executor layer (L3)**: sandboxed coding runs whose event log feeds a receipt |
| **Microsoft Agent Framework** | Python, .NET (no TypeScript) | MIT † | yes, through connectors; Claude Agent SDK and Copilot SDK connectors were stable at Build 2026 | via hosted agents †; not a sandbox by itself | graph workflows with checkpointing; HITL; middleware hooks; memory/context providers | MCP; A2A 1.0 "imminent" at the 1.0 release | **1.0 GA, April 2026**, stable APIs; successor to Semantic Kernel and AutoGen, which are now in maintenance | **Coordinator candidate (EA-02)** if Python is accepted |
| **LangGraph** (JS and Python) | TypeScript, Python | MIT (checkpoint package; a third-party review says the same for LangGraph.js) | yes, via LangChain model integrations | none built in | **checkpointers = durable execution**; threads; three durability modes; interrupts for HITL | MCP † | 1.0, Oct 2025 (stable major) | **Coordinator candidate (EA-02)** in TypeScript; the LangChain dependency tree needs measuring (R9) |
| **Mastra** | TypeScript | Apache-2.0 core plus an enterprise licence in `ee/` directories (one mirror says MIT, which conflicts) | yes † | none built in | workflows with suspend/resume, snapshots and HITL; evals | MCP † | 1.0 reported for Jan 2026 (sources inconsistent) | TypeScript coordinator alternative; the `ee/` boundary must be checked |
| **OpenAI Agents SDK** | Python, TypeScript | MIT † | official docs point to provider/adapter interfaces; third-party proxies (LiteLLM, Portkey) are also used | none built in | durable via a Temporal integration; built-in tracing † | MCP † | stable † | Possible, but tracing goes to the vendor by default † (R10). Medium fit. |
| **Google ADK** | Python, Go, Java, TypeScript, Kotlin | Apache-2.0 (`google/adk-js` README) | Gemini-first; other models via connectors † | via Agent Engine † | sessions/state † | **A2A-native** | the TypeScript package was shown as "Preview"; requires Node ≥ 20.19 | Watch. Relevant later for the A2A Supervisor interface. |
| **Claude Agent SDK** | Python, TypeScript | governed by Anthropic **Commercial Terms**; the Python repo is reportedly MIT (secondary) | **no**: tied to one model vendor | inherits the Claude Code tool permissions † | sessions † | MCP | stable | **Executor adapter only**, like Codex. Never the core (R1, R8). |
| **No framework** (plain Node 22, `node:test`, the keeper/bridge `tick(ctx)` pattern) | JavaScript | n/a (own code) | yes, because no model is needed for reconciliation | n/a (read-only) | JSON checkpoint files plus a full re-scan every tick (the keeper rule) | MCP/GitHub/Notion clients as plain HTTP | — | **EA-01 Observer (L0): recommended** |

## 3. Standards and protocols

| Standard | Status (date) | What it gives the EA | Recommendation |
|---|---|---|---|
| **in-toto Attestation Framework** | Statement v1, latest release v1.1.0; DSSE v1.0 envelope; vetted predicates include SLSA Provenance, **Test Result**, Runtime Traces and SCAI | The receipt envelope. Already adopted in EAR v0.1. | **Keep.** Evaluate the vetted Test Result predicate as a companion statement to `tests[]` instead of a custom shape. Sign with DSSE only on the CI-bot side, since signing a self-report adds no trust (DESIGN-006 §5.1). |
| **SLSA v1.2** | Released Nov 2025, backwards compatible with v1.1. Adds the **Source Track**: L2 = change history plus *source provenance* (contributors, process, parents). Adds Verified Properties. Build Environment and Dependency tracks are still in development. | EAR `input` / `output` / `authorization` are close to source provenance | **Map EAR to Source Track L2** in EA-03, and state which SLSA properties a receipt does *not* claim |
| **GitHub Artifact Attestations** | Uses Sigstore and `actions/attest` (`attest-build-provenance` v4 is a wrapper). Public repos on all plans use the public-good instance with a transparency log. Private repos need Enterprise Cloud and use GitHub's instance, which has no transparency log. | The CI can sign its own evidence artefacts. This closes the "digest from metadata only" limitation in the PR #31 example. | **Cheapest real improvement.** Proposed as a separate CI change for gflo-pie, which is public. Not done here. |
| **SCITT** | **RFC 9943** (Standards Track, 2026; the month differs between mirrors), with COSE receipts in RFC 9942. SCRAPI is still a draft. | A transparency service: policy-checked statements plus receipts | Later (EA-03/04): an off-chain, non-crypto-native counterpart to EAS for enterprise consumers |
| **OpenTelemetry GenAI semantic conventions** | **All "Development"**, none stable. Moved to `semantic-conventions-genai` on 2026-06-12; no tagged release in that repo as of July. | Telemetry vocabulary such as `invoke_agent` and `create_agent` spans | Use for telemetry with a pinned version. **Spans are never evidence** (I4). Expect churn. |
| **MCP** | Governed by the Agentic AI Foundation (Linux Foundation) since 2025-12-09 | Tool access for the Observer (GitHub, Notion) | Use **read-only scopes and an allowlist of servers**. MCP servers are a supply-chain risk: OWASP Agentic Top 10 ASI04, and the fail-open `guard.ts` lesson from OctoPush. |
| **A2A v1.0** | First stable spec, April 2026 (Linux Foundation). Agent card at `/.well-known/agent-card.json`. | A candidate for the EA ↔ PIE Supervisor AI interface (DESIGN-006 §10) | Later. Not needed for L0–L2. |
| **AGENTS.md** | AAIF, plain Markdown, no schema | A briefing file for executors | **Recommend** for gflo-pie (DESIGN-006 §11 hygiene), as a separate change |
| **Agent Trace** (Cursor) | Draft RFC; on the Thoughtworks Radar (Apr 2026); early tools: Cline, OpenCode, Git AI | Line-level human/AI attribution | Complements EAR, which works at task level. It could feed the `contribution` HC/AC/CC fields. **Assess**, don't adopt yet. |
| **ERC-8004** | Mainnet since late Jan 2026. Empirical study (arXiv 2606.26028 v2): registry reputation "cannot currently serve as a trust signal"; 73.5% / 59.2% / 90.6% of reviewers show coordinated Sybil behaviour (Ethereum / BSC / Base); only 3% / 4% / 15% of registrations are live | Identity facts only | **Confirms DESIGN-003:** use identity, never import raw feedback; GFLO acts as a trusted client |
| **Agent action receipt drafts** | **Crowded and unadopted.** IETF individual drafts AER-1, Agent Action Receipts, AI Attestation Receipts, Acta signed receipts; the Agent Receipts open protocol; AgentLair via SCITT | Signed records, usually per **tool call** | **Don't compete on format.** Keep the in-toto envelope, publish a mapping once one draft gains adoption, and differentiate on claims reconciliation, role separation and operator-capped reputation. |

### 3.1 Neighbours the project already names (not frameworks)

The GFLO Notion pages (GFLO Sovereign summary, Agent Proof MVP, partner pages) already list comparable products and partners. They are comparison points or possible integration partners, **never dependencies of the EA core**:

| Group | Named in the project | Relation to the EA |
|---|---|---|
| Tracing and observability | LangSmith, OpenTelemetry GenAI conventions | they record what happened; the EA reconciles claims against evidence. Telemetry is never evidence (I4). |
| Agent identity and runtime control | Microsoft Entra Agent ID, AWS AgentCore interceptors, Okta for AI Agents | they answer who the agent is and what it may call; the EA records what it verifiably did |
| Personhood and reputation | Human Passport, Talent Protocol, Neptuv (0–100 trust score for ERC-8004 agents) | complementary. The project's shared rule with Neptuv: a score is not a PIE activity proof, and a PIE proof is not a general agent reputation. |
| Receipts and evidence | Verid (Merkle-committed evidence, CLI-checked receipts), AIPOU (signed receipts) | closest on format; the EA does not compete on format (§3) |
| Claim vs evidence | **Aimparency** (intent → plan → action → commit graph, "agent-declared done vs host-observed evidence") | the closest conceptual neighbour of EA-01 |
| External evaluator | VESPERA (local agent runtime with a permission matrix) | named in the project as the preferred external evaluator; a candidate independent verifier (DESIGN-006 §3.2) |

## 4. Fit against the requirements

A desk assessment, not a benchmark. ● good · ◐ partial or unclear · ○ poor.

| | R1 model | R2 deny-default | R3 isolation | R4 durable | R5 event log | R6 HITL | R7 language | R8 licence | R9 footprint | R10 telemetry | R12 stable |
|---|---|---|---|---|---|---|---|---|---|---|---|
| No framework | ● | ● | ○ (n/a at L0) | ◐ | ◐ | ◐ | ● | ● | ● | ◐ | ● |
| OpenHands SDK | ● | ◐ | ● | ● | ● | ◐ | ◐ (Python) | ● | ◐ | ◐ | ● |
| MS Agent Framework | ● | ◐ | ◐ | ● | ◐ | ● | ◐ (Python/.NET) | ● † | ◐ | ● † | ● |
| LangGraph (JS) | ● | ◐ | ○ | ● | ◐ | ● | ● | ● | ◐ | ◐ | ● |
| Mastra | ● † | ◐ | ○ | ● | ◐ | ● | ● | ◐ (`ee/`) | ◐ | ◐ | ◐ |
| OpenAI Agents SDK | ◐ | ◐ | ○ | ◐ | ◐ | ◐ | ● | ● † | ◐ | ○ † | ● † |
| Google ADK (TS) | ◐ | ◐ | ◐ | ◐ | ◐ | ◐ | ● | ● | ◐ | ◐ | ○ |
| Claude Agent SDK | ○ | ◐ | ◐ | ◐ | ◐ | ◐ | ● | ○ | ◐ | ◐ | ● |

No framework gives **R2** (deny-by-default authority) for free. It has to come from the EA's own policy layer (DESIGN-006 I2, I6) whatever framework is chosen.

## 5. Recommendation (for a human decision)

1. **EA-01 Observer (L0): no framework.**
   - Node 22.23.3, `node:test`, the existing `canonical()`, and plain HTTP reads from the GitHub and Notion APIs.
   - The `tick(ctx)` shape with `dryRun`, in a **separate repository**.
   - Rationale: the reconciler needs no LLM to decide verdicts, and the smallest supply chain makes the verdicts easiest to audit.
   - **Confirmed by the project:** the EA-BOOT-01/02 study (Notion card, 2026-11-29, reported) concluded that "no new middleware is justified" and that `tick(ctx)`, the binding/issuer/bridge adapters and the canonical checker are to be reused (DESIGN-006 §3.4).
   - **Two runtimes:** CI pins Node 22.23.3, and the G01 reproduction ran on Node 24.22.2 with identical canonical values (reported, DESIGN-006 §5.6). EA-01 tests run on both.
2. **EA-02 Coordinator: a one-week spike between two candidates.**
   - **Microsoft Agent Framework (Python)**: stable 1.0, checkpointed workflows, HITL, connectors to the Claude and Copilot SDKs.
   - **LangGraph JS (TypeScript)**: language fit, durable checkpointers.
   - Mastra is the TypeScript fallback.
   - Same test for both (§7). Decide after the spike, not before.
3. **Executor layer (L3, later): OpenHands SDK** as the open, model-agnostic, sandboxed executor. Its event-sourced log is the best receipt input found. Codex and Claude Code stay as adapters. The Claude Agent SDK is used only as an adapter, because of the model lock-in and the commercial terms.
4. **Standards:**
   - Keep in-toto v1.
   - Evaluate the Test Result predicate.
   - Propose GitHub artifact attestations for gflo-pie CI evidence.
   - Map EAR to SLSA v1.2 Source Track L2.
   - Read-only MCP for the Observer.
   - A2A and SCITT later; AGENTS.md soon; Agent Trace: assess.
5. **Not recommended:**
   - a single-vendor SDK as the core;
   - importing ERC-8004 feedback;
   - OTel spans as evidence;
   - inventing a competing receipt *format*.

## 6. Adoption gates (for any framework)

| Gate | Check |
|---|---|
| A1 | Read the LICENSE file at a pinned commit, including any `ee/` or enterprise directories |
| A2 | Dependency inventory and lockfile; `npm ci --ignore-scripts` or the pip equivalent with hashes |
| A3 | No default telemetry egress; OTel goes only to an endpoint we configure |
| A4 | Deny-by-default tool permissions shown in a negative test |
| A5 | One checkpoint/resume reproduced after a forced kill |
| A6 | A review against the OWASP Top 10 for Agentic Applications 2026, especially supply chain (ASI04) and goal hijacking |
| A7 | No secret, wallet or chain key reachable from the agent process (DESIGN-006 L0–L3) |

## 7. Spike plan (EA-00b, NOT RUN)

**Task:** the same synthetic task for every candidate: reconcile the claims in PR #31 against its CI, and produce the DESIGN-006 EAR.

**Measure:**
- lines of glue code;
- direct and transitive dependencies;
- time to a durable resume after a kill;
- HITL pause and approve;
- OTel export to a local collector;
- a deny-default tool test;
- whether the produced receipt validates against `docs/schemas/engineering-activity-receipt-v0.1.schema.json`.

**Budget:** external cost 0 and local models or stubs only. The run happens outside gflo-pie, in the future EA repository.

## 8. Sources (accessed 2026-11-29)

**Frameworks**
- OpenHands SDK paper: https://arxiv.org/abs/2511.03690 (v2 HTML: https://arxiv.org/html/2511.03690v2)
- OpenHands SDK repo: https://github.com/OpenHands/software-agent-sdk
- OpenHands SDK docs: https://docs.openhands.dev/sdk/arch/overview · https://docs.openhands.dev/sdk/guides/convo-persistence · https://docs.openhands.dev/sdk/guides/agent-server/docker-sandbox
- Microsoft Agent Framework 1.0: https://devblogs.microsoft.com/agent-framework/microsoft-agent-framework-version-1-0/
- Microsoft Agent Framework coverage: https://visualstudiomagazine.com/articles/2026/04/06/microsoft-ships-production-ready-agent-framework-1-0-for-net-and-python.aspx · https://infoq.com/news/2026/08/agent-framework-harness-ga
- LangGraph: https://blog.langchain.com/langchain-langgraph-1dot0 · https://docs.langchain.com/oss/javascript/langgraph/durable-execution · https://www.npmjs.com/package/@langchain/langgraph-checkpoint
- Mastra: https://github.com/mastra-ai/mastra · https://mastra.ai/blog/mastrav1
- OpenAI Agents SDK: https://developers.openai.com/api/docs/guides/agents/models · https://openai.github.io/openai-agents-js
- Google ADK: https://github.com/google/adk-js · https://developers.googleblog.com/en/introducing-agent-development-kit-for-typescript-build-ai-agents-with-the-power-of-a-code-first-approach/
- Claude Agent SDK: https://code.claude.com/docs/en/agent-sdk/overview · https://github.com/anthropics/claude-agent-sdk-typescript

**Provenance and attestation**
- in-toto: https://github.com/in-toto/attestation · https://github.com/in-toto/attestation/blob/main/spec/v1/envelope.md
- SLSA v1.2: https://slsa.dev/blog/2025/11/announce-slsa-v1.2 · https://slsa.dev/spec/v1.2/source-requirements
- GitHub artifact attestations: https://docs.github.com/en/actions/concepts/security/artifact-attestations · https://github.com/actions/attest-build-provenance
- SCITT: https://www.rfc-editor.org/rfc/rfc9943.html

**Telemetry and agent interoperability**
- OTel GenAI: https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-agent-spans/ · https://www.dash0.com/knowledge/opentelemetry-genai-semantic-conventions-explained
- A2A: https://www.linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year · https://aaif.io/blog/a2a-v1-0-a-builder-s-guide-part-1-discovery-tasks-and-clients
- AAIF / MCP / AGENTS.md: https://linuxfoundation.org/press/linux-foundation-announces-the-formation-of-the-agentic-ai-foundation

**AI attribution**
- Agent Trace: https://github.com/cursor/agent-trace · https://www.infoq.com/news/2026/02/agent-trace-cursor · https://www.thoughtworks.com/radar/platforms/agent-trace
- Git AI: https://github.com/git-ai-project/git-ai

**Agent identity and receipts**
- ERC-8004 study: https://arxiv.org/abs/2606.26028
- ERC-8004 mainnet: https://www.theblock.co/news/ecosystems/2026-01-28-ethereum-ai-agentic-economy-mainnet-387345
- Receipt drafts: https://datatracker.ietf.org/doc/html/draft-zambo-aer1-26 · https://www.ietf.org/archive/id/draft-sahu-agent-action-receipts-00.html · https://www.ietf.org/archive/id/draft-chueayen-attestation-receipts-05.html · https://www.ietf.org/archive/id/draft-farley-acta-signed-receipts-03.html · https://github.com/agent-receipts

**Agentic security**
- OWASP Agentic Top 10: https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/
