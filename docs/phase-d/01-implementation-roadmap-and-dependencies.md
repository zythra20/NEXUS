# Phase D.1 — Implementation Roadmap, Dependency Graph & MVP Scope

## 1. Package & Module Dependency Graph

NEXUS follows a strict acyclic dependency hierarchy (`pnpm` workspace monorepo per `ADR-007`). Lower layers never import higher layers.

```mermaid
flowchart BT
    Schemas["@nexus/core: schemas + errors"] --> Persist["@nexus/core: TraceLogger + JSONL/SQLite"]
    Schemas --> Policy["@nexus/core: PolicyGate + SecretRedactor"]
    Persist --> Policy
    Policy --> Tools["@nexus/core: ToolRegistry"]
    Schemas --> CtxMem["@nexus/core: ContextAssembler + MemoryManager"]
    Policy --> CtxMem
    Schemas --> Router["@nexus/core: ModelRouter"]
    Persist --> Router
    Tools & CtxMem & Router --> Orch["@nexus/core: Orchestrator + Worktrees + Verifier"]
    Orch --> Providers["@nexus/providers"]
    Schemas --> AdapterSDK["@nexus/adapters: IRuntimeAdapter + BaseExporter"]
    Policy --> AdapterSDK
    AdapterSDK --> InitRT["@nexus/adapters: OpenCode + Copilot/VS Code + Standalone"]
    AdapterSDK --> ExtRT["@nexus/adapters: Claude Code, Codex, Cursor, Windsurf, Cline, Roo Code"]
    Orch & Providers & InitRT --> CLI["@nexus/cli"]
    Orch -.->|"Optional MCP/CLI IPC"| PySidecars["sidecars/python (nexus-eval, nexus-graph)"]
```

## 2. Detailed Implementation Roadmap (Milestones M0–M6)

| Milestone | Focus | Priority Alignment | Target Phase |
|---|---|---|---|
| **M0: Monorepo & CI Foundation** | `pnpm` workspace, TypeScript strict config, Vitest, ESLint/Prettier, CI gates | Repository hygiene before code | MVP |
| **M1: Schemas, Registry & Persistence** | Zod schemas (`02-schemas-and-contracts.md`), `SpecRegistry`, `SecretRedactor`, `TraceLogger` (JSONL + crash-resume fold) | Schemas & persistence before orchestration | MVP |
| **M2: PolicyGate & Safe Tool Execution** | `PolicyGate` invariants, 5 built-in profiles, `ToolRegistry`, built-in read-only/scoped tools | Permission enforcement before exposing tools | MVP |
| **M3: Orchestrator, Worktrees & Verifier** | Complexity classifier, Fast Path, Hybrid DAG+FSM, `ClaimLease`, git worktrees, `Verifier`, `nexus resume` | Runtime-neutral core execution | MVP |
| **M4: Context, Memory & Model Routing** | `ContextAssembler` (token budgeter), `MemoryManager` (8 scopes), `ModelRouter` + `IProviderAdapter` (OpenAI/Anthropic/Google/Ollama) | Complete runtime-neutral core | MVP |
| **M5: Adapter SDK & Initial Integrations** | `IRuntimeAdapter` SDK, `strict`/`best-effort` validator, **Standalone CLI**, **OpenCode** adapter, **GitHub Copilot / VS Code** adapter | Adapter infra first; OpenCode & Copilot priority | MVP |
| **M6: Extended Runtimes & Python Sidecars** | Remaining 6 runtime adapters (Claude Code, Codex, Cursor, Windsurf, Cline, Roo Code), `nexus-graph` & `nexus-eval` Python sidecars | Post-MVP extensibility | Post-MVP |

## 3. MVP Definition & Explicit Out-of-Scope Features

### MVP Scope (M0–M5)
- Runtime-neutral `@nexus/core` (schemas, `SpecRegistry`, `PolicyGate`, `SecretRedactor`, `Orchestrator`, `Verifier`, `ContextAssembler`, `MemoryManager`, `ModelRouter`, `TraceLogger`).
- Standalone CLI (`nexus init`, `validate`, `run`, `resume`, `status`, `trace`, `audit`, `export`).
- First-wave adapters: **Standalone**, **OpenCode**, and **GitHub Copilot / VS Code**, plus `IRuntimeAdapter` contract tests.
- All 13 core test scenarios (`TC-01`–`TC-13` excluding post-MVP runtime targets in `TC-10`).

### Explicitly Out-of-Scope for MVP
- Remaining 6 runtime adapters (deferred to M6).
- Python sidecars `nexus-eval` (Docker/Harbor) and `nexus-graph` (AST graph) — core degrades gracefully to grep/repo-map until M6.
- Optional SQLite index cache (JSONL is canonical; SQLite added only if query latency requires it).
- Web UI / desktop companion app, hosted SaaS control plane, or distributed multi-machine execution.

## 4. Definition of Done (Global & Per-Milestone)

Every milestone is complete **only** when:
1. All milestone tasks pass unit, contract, and security tests (`pnpm test`).
2. `tsc --noEmit`, linter, and secret-scan checks pass with zero errors.
3. No placeholder or stub implementations claim supported status.
4. Documentation (`README.md`, `ROADMAP.md`, compatibility matrix) matches actual verified state.
5. **Milestone-Specific Gates:**
   - **M1:** `TC-01`, `TC-12` (fold logic), `TC-13` pass.
   - **M2:** `TC-04`, `TC-05` pass; zero `.env*` bypasses.
   - **M3:** `TC-02`, `TC-03`, `TC-06`, `TC-11`, `TC-12` pass.
   - **M4:** `TC-07`, `TC-08`, `TC-09` pass.
   - **M5:** `TC-10` passes for Standalone, OpenCode, and Copilot/VS Code; end-to-end smoke run succeeds.
   - **M6:** `TC-10` passes for all 9 runtimes; Python sidecar graceful degradation verified.
