# Phase B.3 — Orchestration Engine & SDLC Workflows

## 1. Orchestration Approach Comparison

| Approach | Strengths | Weaknesses | Fit for NEXUS |
|---|---|---|---|
| **Pure Finite State Machine (FSM)** | Deterministic, easy to audit & checkpoint | Awkward for parallel fan-out/fan-in | Good for single-task lifecycle |
| **Directed Acyclic Graph (DAG)** | Clear dependencies, safe parallelism | Poor for cyclic retry/review loops | Good for task decomposition |
| **Event-Driven Choreography** | Decoupled, reactive | Hard to debug, trace, or bound | Good for hooks/observability, risky for core control |
| **Hybrid DAG + Per-Node FSM (Selected)** | Explicit dependencies + bounded per-node state & retry loops | Moderate implementation complexity | **Best fit:** predictable, checkpointable, supports both linear and parallel execution |

## 2. Execution State Machine (Per TaskNode)

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Blocked : "Dependencies unmet"
    Pending --> Ready : "Dependencies satisfied"
    Blocked --> Ready : "Upstream verified"
    Ready --> Authorized : "PolicyGate passes"
    Ready --> Failed : "Policy denied"
    Authorized --> Running : "Claimed with TTL"
    Running --> AwaitingApproval : "HITL gate triggered"
    AwaitingApproval --> Running : "Approved"
    AwaitingApproval --> Cancelled : "Denied / Timeout"
    Running --> Verifying : "Agent returned output"
    Verifying --> Completed : "Deterministic checks pass"
    Verifying --> Running : "Checks fail & retries left"
    Verifying --> Failed : "Retries exhausted"
    Running --> TimedOut : "Timeout exceeded"
    TimedOut --> Running : "Retry policy allows"
    TimedOut --> Failed : "Max retries reached"
```

## 3. Task, Subtask, and Workflow Schemas

- **TaskSpec:** `id`, `title`, `complexity` (`trivial | standard | complex`), `risk` (`low | medium | high`), `depends_on[]`, `assigned_agent`, `input`, `acceptance_criteria[]`, `verifiers[]`, `isolation` (`none | worktree`), `timeout_s`, `max_retries`.
- **WorkflowSpec:** `id`, `version`, `trigger`, `complexity_threshold`, `nodes[]`, `edges[]`, `concurrency_limit`, `approval_gates[]`.
- **Lease/Claim Semantics:** Inspired by `beads`, parallel workers acquire a time-bounded claim (`claim_ttl`) on `Ready` nodes to prevent duplicate execution.

## 4. Concurrency, Checkpoints, and Recovery

- **Concurrency Limits:** Configurable `max_parallel_tasks` (default: 3) and per-provider rate-limit buckets.
- **Parallel Isolation:** Write-capable parallel tasks run in isolated git worktrees (`.nexus/worktrees/<task-id>`). Read-only tasks share the workspace safely.
- **Conflict Resolution:** Worktrees merge sequentially into the target branch after passing their own verifiers; merge conflicts trigger a dedicated `conflict-resolver` or HITL gate.
- **Checkpoints & Resume:** Every state transition appends an immutable event to `.nexus/runs/<run-id>/events.jsonl`. On crash or cancellation, `nexus resume <run-id>` reconstructs state from the last `Completed` node and re-queues interrupted `Running` nodes idempotently.

## 5. Adaptive SDLC Workflows

NEXUS avoids forcing heavy ceremony onto small tasks by classifying complexity first:
1. **Fast Path (`trivial`):** Single-agent execution -> targeted test/lint verification -> done.
2. **Bug-Fix Path:** Reproduce failing test -> root-cause analysis -> scoped fix -> verify original symptom resolved.
3. **Spec-Driven Path (`complex`):** `explore` -> `proposal` -> `spec (WHEN/THEN scenarios)` -> `design` -> `task DAG` -> `parallel worktree implementation (TDD)` -> `independent review` -> `verification gate`.
4. **Research / Assessment Path:** Multi-source evidence gathering -> trade-off matrix -> `go | clarify | stop` decision artifact.
