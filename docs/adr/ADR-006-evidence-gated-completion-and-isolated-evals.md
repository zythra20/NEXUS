# ADR-006: Evidence-Gated Completion and Isolated Harness Evaluations

- **Status:** Accepted
- **Date:** 2026-12-12

## Context
Agents frequently claim tasks are complete despite failing tests or type errors (`Superpowers` addresses this with `verification-before-completion`). Furthermore, `agent-skill-eval` proved that running skill evaluations on a shared host workspace leaks parent directories, `/tmp`, and global installs.

## Decision
1. Require a `Verifying` state before any `TaskNode` can reach `Completed`, executing deterministic checks (tests, typechecks, linters, schema validation) independently of the agent's self-report.
2. Run end-to-end agent/skill evaluations in isolated containers or ephemeral git worktrees with `with_capability` vs `without_capability` A/B baselines.

## Consequences
- **Positive:** Prevents false-positive completions and benchmark contamination.
- **Negative:** Adds execution time for deterministic checks and requires Docker/worktree support for full Level-10 evals.
