# Phase D.2 — Milestones & Atomic Implementation Task Breakdown

## 1. Atomic Task Breakdown (M0–M6)

| Task ID | Milestone | Package | Description | Depends On | Verification / Deliverable |
|---|---|---|---|---|---|
| **T-001** | M0 | Root | Initialize `pnpm-workspace.yaml`, root `package.json`, `tsconfig.base.json` (Node 22+, ESM, strict). | — | `pnpm -v` & `tsc --version` succeed |
| **T-002** | M0 | Root | Configure ESLint, Prettier, Vitest workspace, `.gitignore`, `.editorconfig`, `LICENSE` (MIT). | T-001 | `pnpm lint` & `pnpm test` run cleanly |
| **T-003** | M1 | `@nexus/core` | Implement error taxonomy (`NexusError` codes) & Zod schemas for `AgentSpec`, `PermissionProfile`, `ToolContract`, `TaskNode`, `WorkflowSpec`. | T-002 | Schema unit tests pass |
| **T-004** | M1 | `@nexus/core` | Implement `SpecRegistry` (discover `.nexus/`, validate, merge `.nexus/custom/`). | T-003 | **TC-01** (< 500ms for 50 specs) |
| **T-005** | M1 | `@nexus/core` | Implement `SecretRedactor` (regex + entropy heuristics). | T-002 | **TC-13** (zero raw secrets) |
| **T-006** | M1 | `@nexus/core` | Implement `TraceLogger` (append-only `events.jsonl` + state-fold recovery helper). | T-003, T-05 | Event round-trip & fold unit tests |
| **T-007** | M2 | `@nexus/core` | Implement `PolicyGate` with immutable `.env*`/`.nexus/policies/**` deny rules & 5 built-in profiles. | T-003, T-006 | **TC-04**, **TC-05** pass |
| **T-008** | M2 | `@nexus/core` | Implement `ToolRegistry` & core tools (`fs.read_range`, `fs.write_scoped`, `git.diff`, `cmd.exec_allowlisted`) routed through `PolicyGate`. | T-007 | Tool contract & timeout tests pass |
| **T-009** | M3 | `@nexus/core` | Implement complexity classifier (`trivial | standard | complex`) & Fast Path executor. | T-004, T-008 | **TC-02** passes |
| **T-010** | M3 | `@nexus/core` | Implement `TaskNode` FSM, DAG scheduler, `ClaimLease` TTL, & `AwaitingApproval` HITL gate. | T-006, T-007 | **TC-06** & FSM transition tests |
| **T-011** | M3 | `@nexus/core` | Implement git worktree manager (`.nexus/worktrees/<id>`) & conflict-safe sequential merge. | T-010 | **TC-03** passes |
| **T-012** | M3 | `@nexus/core` | Implement `Verifier` (deterministic command/schema/file checks) & `Orchestrator.resumeRun()`. | T-010, T-011 | **TC-11**, **TC-12** pass |
| **T-013** | M4 | `@nexus/core` | Implement `ContextAssembler` (tiered loading, deduplication, `max_tokens` budget, untrusted tags). | T-007 | **TC-07** passes |
| **T-014** | M4 | `@nexus/core` | Implement `MemoryManager` (8 scopes, TTL/commit invalidation, conflict precedence). | T-005, T-013 | **TC-08** passes |
| **T-015** | M4 | `@nexus/core` & `@nexus/providers` | Implement `ModelRouter` (capability matching, `local_only` fail-closed, circuit breaker) + `IProviderAdapter` (OpenAI, Anthropic, Google, Ollama). | T-006 | **TC-09** & circuit-breaker tests |
| **T-016** | M5 | `@nexus/adapters` | Implement `IRuntimeAdapter` base SDK, `CapabilityMatrix` validator, and `strict` vs `best-effort` exporter. | T-004 | Adapter contract harness passes |
| **T-017** | M5 | `@nexus/adapters` | Implement **Standalone** runtime adapter (native `Orchestrator` + `PolicyGate` bridge). | T-012, T-015, T-016 | **TC-10** (Standalone) passes |
| **T-018** | M5 | `@nexus/adapters` | Implement **OpenCode** adapter (`opencode.json`, `.opencode/agent/*.md`, `.opencode/skills/`, generated hook plugin). | T-016 | **TC-10** (OpenCode) passes |
| **T-019** | M5 | `@nexus/adapters` | Implement **GitHub Copilot / VS Code** adapter (`.github/copilot-instructions.md`, `.github/instructions/*.instructions.md`, `.github/skills/`, MCP config). | T-016 | **TC-10** (Copilot/VS Code) passes |
| **T-020** | M5 | `@nexus/cli` | Implement CLI commands (`init`, `validate`, `export`, `run`, `resume`, `status`, `trace`, `audit`). | T-017, T-018, T-019 | End-to-end CLI smoke tests pass |
| **T-021** | M6 | `@nexus/adapters` | Implement **Claude Code** adapter (`CLAUDE.md`, `.claude/agents/`, `.claude/settings.json` hooks/permissions). | T-016 | **TC-10** (Claude Code) passes |
| **T-022** | M6 | `@nexus/adapters` | Implement **OpenAI Codex** adapter (`AGENTS.md`, `.codex/config.toml` sandbox/approval flags, `.agents/skills/`). | T-016 | **TC-10** (Codex) passes |
| **T-023** | M6 | `@nexus/adapters` | Implement **Cursor** adapter (`.cursor/rules/*.mdc`, `.cursor/hooks.json`, `.cursor/mcp.json`). | T-016 | **TC-10** (Cursor) passes |
| **T-024** | M6 | `@nexus/adapters` | Implement **Windsurf** adapter (`.windsurfrules`, `.windsurf/rules/`, `.windsurf/workflows/`, 100-tool MCP cap warning). | T-016 | **TC-10** (Windsurf) passes |
| **T-025** | M6 | `@nexus/adapters` | Implement **Cline** & **Roo Code** adapters (`.clinerules`, `.roomodes`, `.roo/rules-{slug}/`). | T-016 | **TC-10** (Cline, Roo Code) pass |
| **T-026** | M6 | `sidecars/python` | Implement optional `nexus-graph` (AST context) & `nexus-eval` (isolated container A/B runner) sidecars + TS graceful fallback. | T-013, T-020 | Sidecar integration & fallback tests |
