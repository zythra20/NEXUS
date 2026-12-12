# Phase A.3 — Requirements, Constraints, Assumptions & Risk Register

## 1. Stakeholder Requirements & Constraints

- **Core Stack:** TypeScript (Node.js 22+); optional Python 3.11+ sidecars for evaluation, AST/graph indexing, and ML/data tasks.
- **Target Runtimes:** OpenCode, GitHub Copilot / VS Code, Claude Code, OpenAI Codex, Cursor, Windsurf, Cline, Roo Code, Standalone CLI/API, plus extensible plugin/adapter interface.
- **Portability:** Canonical NEXUS specs must remain runtime- and provider-neutral. Runtime-specific capabilities (hooks, subagent APIs, sandboxes) live in adapters with explicit capability declarations.
- **Security:** Least privilege by default; untrusted-data isolation; explicit approval gates for destructive/external actions; no fictional sandbox claims.
- **Honest Reporting:** Strict separation between implemented, planned, experimental, and unsupported features.

## 2. Architectural Assumptions

1. **A1 (Schema-First Config):** Canonical specs use JSON Schema / Zod-validated YAML or JSON (`.nexus/`) and compile/export to native runtime artifacts (`.claude/`, `.cursor/`, `.opencode/`, `.github/`, `.windsurf/`, `.clinerules`, `.roomodes`, `AGENTS.md`).
2. **A2 (Local-First Storage):** Initial core persistence uses local filesystem (JSONL/SQLite) with no mandatory external database or vector store.
3. **A3 (MCP as Tool Bridge):** Model Context Protocol (MCP) is the primary standard for exposing NEXUS tools/context to external IDE runtimes, supplemented by native CLI/plugin hooks where available.
4. **A4 (Adaptive Ceremony):** Simple tasks bypass heavy SDD/multi-agent pipelines; complexity estimation routes tasks to the minimal sufficient workflow.

## 3. Open Questions (For Phase C/D)

1. Package distribution model: single monorepo (`pnpm` workspaces) vs. separate npm packages (`@nexus/core`, `@nexus/cli`, `@nexus/adapter-*`)?
2. Default local persistence engine for task ledger & traces: SQLite (`better-sqlite3` / `node:sqlite`) vs. append-only JSONL + in-memory index?
3. Minimum supported Node.js LTS version (22.x recommended for native TypeScript/ESM/test-runner ergonomics).

## 4. Risk Register

| ID | Risk | Likelihood | Impact | Mitigation Strategy |
|---|---|---|---|---|
| **R-01** | **Runtime API/Config Drift:** IDE & CLI harnesses (Cursor, Windsurf, OpenCode, Codex) change hook/agent formats rapidly. | High | High | Versioned adapter contracts + contract tests per runtime; capability flags so core never assumes uniform features. |
| **R-02** | **Lowest-Common-Denominator Trap:** Abstracting across 9+ runtimes strips away powerful native features (e.g., Claude Code hooks, Roo Code modes). | Medium | High | Support `core` portable spec + optional `runtime_overrides` block per adapter; degrade gracefully with explicit warnings. |
| **R-03** | **Multi-Agent Overhead & Token Explosion:** Spawning subagents for trivial tasks wastes tokens, latency, and introduces coordination bugs. | High | Medium | Task complexity classifier + single-agent default; require explicit justification and bounded I/O contracts for every delegation. |
| **R-04** | **Prompt Injection via Repo/Web/MCP:** Untrusted files, issues, or tool outputs hijack agent execution. | High | Critical | Strict data/instruction separation; read-only default profiles; deterministic policy gate outside the LLM; secret redaction. |
| **R-05** | **Eval Leakage & False Confidence:** Agents read sibling workspaces, global skills, or self-report success without verification. | Medium | High | Isolated container/worktree evals (learned from `agent-skill-eval`); independent deterministic verifiers (tests, typecheck, diff). |
| **R-06** | **License Contamination:** Copying code from Apache-2.0 (`graphify`) or GPL dependencies into MIT core. | Low | High | Keep `graphify` as an external CLI/MCP sidecar; enforce license checks in CI; implement original MIT-compatible TS core. |
