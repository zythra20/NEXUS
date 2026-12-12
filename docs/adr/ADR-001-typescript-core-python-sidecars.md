# ADR-001: TypeScript Core with Optional Python Sidecars

- **Status:** Accepted
- **Date:** 2026-12-12

## Context
NEXUS must support 9+ coding agent runtimes (most of which use Node.js/TypeScript, JSON/YAML, and MCP) while also supporting AST/graph indexing, ML routing, and isolated skill evaluation harnesses where Python ecosystems (`tree-sitter`, `agent-skill-eval`) are mature.

## Decision
1. Implement `nexus-core`, CLI, schema validation (Zod/JSON Schema), orchestration, `PolicyGate`, and all runtime adapters in **TypeScript (Node.js 22+)**.
2. Isolate optional **Python 3.11+** modules (AST knowledge graph, sandboxed eval runner, ML/data processing) as **optional sidecars** communicating over CLI/JSON or MCP stdio.

## Consequences
- **Positive:** Single-runtime (`node`) installation for core NEXUS; native alignment with OpenCode, VS Code, Cursor, Cline, and MCP SDKs; zero Python dependency required to run core workflows.
- **Negative:** Sidecar IPC adds minor serialization overhead for graph/eval calls; requires maintaining two build/lint toolchains if sidecars are enabled.
- **Mitigation:** Strict JSON/MCP contracts between TS core and Python sidecars; graceful degradation when Python is absent.
