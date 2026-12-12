# ADR-007: Monorepo Package Layout and Hybrid JSONL + SQLite Persistence

- **Status:** Accepted
- **Date:** 2026-12-12

## Context
Phase A.3 left two open architectural questions: (1) package distribution layout, and (2) local persistence engine. Additionally, Phase B.1 referenced `.nexus/ SQLite + JSONL` while Phase B.3, B.5, and B.7 specified `.jsonl` files.

## Decision
1. **Package Layout:** Organize NEXUS as a `pnpm` workspace monorepo with clean dependency boundaries:
   - `@nexus/core`: Canonical schemas, DAG/FSM orchestrator, `PolicyGate`, `ContextAssembler`, `MemoryManager`, `ModelRouter`, `Verifier`, `TraceLogger`.
   - `@nexus/cli`: CLI entry point (`nexus init`, `nexus export`, `nexus run`, `nexus resume`, `nexus status`, `nexus trace`, `nexus audit`).
   - `@nexus/adapters`: Runtime adapters implementing `IRuntimeAdapter` (one sub-module per runtime: OpenCode, Copilot/VS Code, Claude Code, Codex, Cursor, Windsurf, Cline, Roo Code, Standalone).
   - `@nexus/providers`: Model provider adapters (`IProviderAdapter`).
   - `sidecars/python/`: Optional Python 3.11+ packages (`nexus-eval`, `nexus-graph`).
2. **Persistence:** Use **append-only JSONL** as the canonical, git-inspectable source of truth for run events (`.nexus/runs/<run-id>/events.jsonl`), task ledgers, agent memory, and eval history, paired with an **optional, rebuildable local SQLite index** (`.nexus/cache/index.sqlite`) for fast queries.

## Consequences
- **Positive:** Resolves the Phase B.1 vs B.3/B.5/B.7 persistence ambiguity; JSONL remains human-readable and crash-safe; SQLite is strictly a rebuildable cache (zero lock-in or migration fragility).
- **Negative:** Requires keeping `pnpm-workspace.yaml` and internal TypeScript project references synchronized.
