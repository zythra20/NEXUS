# Phase C.1 — Phase A/B Consistency Audit & System Requirements

## 1. Phase A & B Consistency and Gap Audit

Before specifying implementation contracts, existing Phase A and B documents were audited for contradictions, missing decisions, and unresolved risks:

| Finding | Source | Resolution in Phase C |
|---|---|---|
| **Built-in profile naming mismatch:** `02-domain-model-and-agent-spec.md` example used `read-only-reviewer`, while `04-security-and-threat-model.md` defined `reviewer`. | Phase B.2 vs B.4 | Standardized built-in profile IDs to `read-only`, `scoped-implementer`, `reviewer`, `researcher`, `privileged-ops`; custom profiles may extend them via `extends`. |
| **Persistence ambiguity:** B.1 mentioned `SQLite + JSONL`, while B.3/B.5/B.7 specified `.jsonl` only. | Phase B.1 vs B.3/B.5/B.7 | Resolved via **ADR-007**: append-only JSONL is canonical; SQLite is an optional rebuildable query cache. |
| **Open questions from Phase A.3:** Monorepo vs. multi-repo, Node.js version, local DB choice. | Phase A.3 §3 | Resolved via **ADR-007** (`pnpm` workspace monorepo, Node.js 22+ LTS). |
| **Missing `strict` vs `best-effort` export semantics:** Mentioned in B.8 without concrete error behavior. | Phase B.8 §1 | Defined explicit `ExportMode` (`strict | best-effort`) and capability mismatch rules in `02-schemas-and-contracts.md` and `04-security-validation-and-test-strategy.md`. |
| **Missing `ClaimLease` fields in `TaskNode`:** B.3 required `claim_ttl` but B.2 `TaskNode` omitted lease fields. | Phase B.2 vs B.3 | Added `claim: { owner_id, claimed_at, expires_at }` to `TaskNode` schema in `02-schemas-and-contracts.md`. |

## 2. Functional Requirements

| ID | Requirement | Priority | Source |
|---|---|---|---|
| **FR-01** | **Canonical Spec Registry:** Load, validate (Zod/JSON Schema), and version-check `.nexus/agents/*.yaml`, `workflows/*.yaml`, `policies/*.yaml`, and `skills/*/SKILL.md` without core code changes. | Must | B.2 |
| **FR-02** | **Adaptive Complexity Routing:** Classify incoming requests (`trivial | standard | complex`) and route trivial tasks to a single-agent Fast Path without DAG/SDD overhead. | Must | B.3 |
| **FR-03** | **Hybrid DAG + FSM Execution:** Schedule `TaskNode` dependencies, enforce `max_parallel_tasks`, manage `claim_ttl` leases, and persist state transitions to `events.jsonl`. | Must | B.3, ADR-003 |
| **FR-04** | **Deterministic PolicyGate:** Evaluate every tool call, FS read/write, shell command, and network request against `AgentProfile ∩ TaskScope ∩ WorkspacePolicy` outside the LLM. | Must | B.4, ADR-004 |
| **FR-05** | **HITL Approval Gates:** Pause `Running` tasks into `AwaitingApproval` for destructive/external/policy-flagged actions and resume or cancel on explicit operator decision. | Must | B.3, B.4 |
| **FR-06** | **Worktree Isolation:** Create/clean up `.nexus/worktrees/<task-id>` for parallel write-capable tasks and verify before merging. | Must | B.3 |
| **FR-07** | **Budgeted Context Assembly:** Assemble context within `max_tokens` using tiered loading, deduplication, secret filtering, and provenance tags. | Must | B.5 |
| **FR-08** | **8-Scope Memory Management:** Enforce scope-specific read/write permissions, TTL/commit invalidation, and conflict precedence (`Policy > User > Verified Code > Spec > Memory`). | Must | B.5, ADR-005 |
| **FR-09** | **Provider-Neutral Model Routing:** Match `model_hints` against `ProviderRegistry`, enforce `local_only` privacy, apply circuit breakers/fallbacks, and log routing reasons. | Must | B.6 |
| **FR-10** | **Runtime Adapter Export & Bridge:** Compile canonical specs to native configs for all 9 target runtimes via `IRuntimeAdapter`, honoring `strict` vs `best-effort` capability checks. | Must | B.8, ADR-002 |
| **FR-11** | **Independent Verification Gate:** Run deterministic `verifiers[]` (tests, typecheck, lint, schema, diff) before transitioning any task to `Completed`. | Must | B.3, ADR-006 |
| **FR-12** | **Checkpoint & Resume:** Reconstruct run state from `events.jsonl` via `nexus resume <run-id>` without re-executing `Completed` nodes. | Must | B.3 |
| **FR-13** | **Trace & Audit Reporting:** Emit secret-redacted JSONL traces and expose `status`, `trace`, and `audit` views. | Must | B.7 |
| **FR-14** | **Optional Python Sidecars:** Integrate AST-graph indexing and isolated container/worktree evals via CLI/MCP with graceful degradation when Python is absent. | Should | ADR-001 |

## 3. Non-Functional Requirements

| ID | Category | Requirement | Target / Measurable Criterion |
|---|---|---|---|
| **NFR-01** | **Startup & CLI Latency** | Core CLI startup and schema validation must not require Python or external DBs. | `nexus validate` < 500 ms on 50 specs |
| **NFR-02** | **Portability** | Core runs on Linux, macOS, and Windows (Node.js 22+ LTS). | All core unit tests pass on Linux/macOS/Windows CI |
| **NFR-03** | **Security / Fail-Closed** | Unknown tools, missing policies, or secret-path reads fail closed. | 100% denial on unapproved `.env*` or unlisted tools |
| **NFR-04** | **Secret Redaction** | No raw API keys or tokens written to traces, memory, or LLM payloads. | 0 secret leaks in redaction test suite |
| **NFR-05** | **Graceful Degradation** | Missing optional sidecars (Python, Docker) or disconnected providers do not crash core. | Core exits cleanly or falls back with actionable warning |
| **NFR-06** | **Auditability** | Every policy decision, model selection, and verification check is traceable by `run_id`. | 100% state transitions recorded in `events.jsonl` |
| **NFR-07** | **Extensibility** | Adding a new agent, workflow, or runtime adapter requires zero edits to `@nexus/core`. | Verified by plugin registration test |
