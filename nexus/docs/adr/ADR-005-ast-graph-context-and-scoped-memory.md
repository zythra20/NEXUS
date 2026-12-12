# ADR-005: Local AST-Graph Context Sidecar and 8-Scope Memory Model

- **Status:** Accepted
- **Date:** 2026-12-12

## Context
Sending entire repositories or flat `MEMORY.md` files wastes tokens, degrades reasoning (especially on local/smaller models, as observed in `ECC`), and mixes ephemeral session notes with authoritative project rules. `Graphify` demonstrates high recall without embeddings via local tree-sitter AST graphs, while `Beads` shows the value of structured task ledgers.

## Decision
1. Keep core context assembly lightweight (repo map + budgeted on-demand file slices) with no mandatory vector DB.
2. Support an optional local AST/knowledge-graph sidecar (e.g., via MCP) with `EXTRACTED` vs `INFERRED` edge provenance.
3. Partition memory into 8 explicit scopes (Session, Task, Agent, Project, User, Org, Repo Knowledge, Eval History) with defined owners, TTLs, and conflict precedence (`Policy > User > Verified Code > Project Spec > Memory`).

## Consequences
- **Positive:** Predictable token budgets, zero external DB setup for MVP, clear provenance and invalidation.
- **Negative:** Cross-file semantic queries fall back to grep/ripgrep when the optional AST sidecar is not installed.
