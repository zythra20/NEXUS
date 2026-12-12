# ADR-002: Canonical Specifications with Capability-Aware Runtime Adapters

- **Status:** Accepted
- **Date:** 2026-12-12

## Context
Target runtimes (`OpenCode`, `Claude Code`, `Codex`, `Copilot/VS Code`, `Cursor`, `Windsurf`, `Cline`, `Roo Code`) have incompatible config formats, hook models, and subagent capabilities. Hard-coding to one runtime creates vendor lock-in; lowest-common-denominator abstraction strips away useful native features (such as Claude Code `PreToolUse` hooks or Roo Code custom modes).

## Decision
1. Maintain canonical specs under `.nexus/` (`agents/`, `workflows/`, `policies/`, `skills/`).
2. Implement `IRuntimeAdapter` per target runtime that declares `RuntimeCapabilities` and compiles canonical specs into native files, with optional `runtime_overrides` blocks.
3. Explicitly warn or fail (in `strict` mode) when a workflow requires a capability the target runtime lacks.

## Consequences
- **Positive:** Write once, export cleanly across 9+ runtimes without duplicating logic; future runtimes plug in via `IRuntimeAdapter`.
- **Negative:** Requires contract tests per adapter to prevent drift as third-party IDEs evolve.
