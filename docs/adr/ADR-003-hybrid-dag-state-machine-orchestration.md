# ADR-003: Hybrid DAG and Per-Node State Machine Orchestration

- **Status:** Accepted
- **Date:** 2026-12-12

## Context
Pure FSMs struggle with parallel fan-out/fan-in; pure DAGs struggle with bounded retry/review loops and HITL interrupts; pure event choreography is hard to debug or bound. Inspired by `LangGraph` (checkpoints/HITL) and `Beads` (dependency graphs & TTL claims), NEXUS needs predictable, resumable execution.

## Decision
Use a **Hybrid DAG + Per-Node State Machine**:
- Tasks form a dependency DAG (`depends_on[]`) with atomic TTL claims (`claim_ttl`).
- Each `TaskNode` follows a strict FSM (`Pending -> Ready -> Authorized -> Running -> [AwaitingApproval] -> Verifying -> Completed | Failed`).
- State transitions persist to an append-only `.nexus/runs/<id>/events.jsonl` log for deterministic checkpoint/resume.
- Trivial tasks bypass DAG decomposition via a single-node Fast Path.

## Consequences
- **Positive:** Safe parallelism (with git worktrees), deterministic resume after failure, explicit HITL pause points, zero multi-agent overhead on simple tasks.
- **Negative:** Requires maintaining worktree cleanup and merge-conflict handling logic.
