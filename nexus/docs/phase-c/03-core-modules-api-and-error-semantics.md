# Phase C.3 — Core Modules, APIs, Events & Error Semantics

## 1. Core Module Specifications (`@nexus/core`)

| Module | Responsibility | Public Interface (Summary) |
|---|---|---|
| `SpecRegistry` | Discover, parse, and Zod-validate agents, workflows, policies, and skills; merge `.nexus/custom/` overrides. | `loadWorkspace(dir)`, `getAgent(id)`, `getWorkflow(id)`, `getPolicy(id)`, `validateAll()` |
| `Orchestrator` | Classify complexity, expand workflow DAG, manage `TaskNode` FSM transitions, acquire/renew TTL claims, coordinate worktrees, and emit checkpoints. | `startRun(request)`, `resumeRun(runId)`, `approveGate(runId, nodeId, actor)`, `cancelRun(runId)` |
| `PolicyGate` | Deterministic authorization of every tool, FS path, shell command, and network target. Enforces immutable deny lists. | `authorize(agentId, profileId, action, target): PolicyEvaluation` |
| `ContextAssembler` | Tiered context selection, AST/repo-map integration, secret filtering, deduplication, and `max_tokens` budgeting. | `assemble(task, agentSpec, budget): Promise<ContextBundle>` |
| `MemoryManager` | Scoped read/write across the 8 memory scopes, commit/TTL invalidation, and conflict precedence resolution. | `read(scope, query)`, `write(scope, entry)`, `invalidate(scope, reason)` |
| `ModelRouter` | Match `model_hints` + privacy policy against healthy providers; manage circuit breakers and fallbacks. | `selectModel(hints, policy): RoutingDecision`, `reportOutcome(provider, ok)` |
| `Verifier` | Execute deterministic `VerifierRule[]` checks independently of agent output before `Completed`. | `verify(task, worktreeDir): Promise<VerificationReport>` |
| `TraceLogger` | Redact secrets and append `TraceEvent` records to `.nexus/runs/<run-id>/events.jsonl`; update optional SQLite index. | `emit(event)`, `readRun(runId)`, `queryAudit(runId)` |

## 2. Canonical Event Contract (`TraceEvent`)

Every state transition, policy check, model call, tool invocation, and verification result emits a `TraceEvent`:

```typescript
export type TraceEventType =
  | "run.started" | "run.completed" | "run.failed" | "run.resumed"
  | "task.transition" | "task.claimed" | "task.worktree_created"
  | "policy.evaluated" | "approval.requested" | "approval.resolved"
  | "context.assembled" | "model.routed" | "tool.invoked"
  | "verification.completed" | "error.raised";

export interface TraceEvent {
  event_id: string;
  timestamp: string;          // ISO-8601
  run_id: string;
  task_id?: string;
  workflow_id?: string;
  agent_id?: string;
  agent_version?: string;
  event_type: TraceEventType;
  payload: Record<string, unknown>; // Always passed through SecretRedactor before write
}
```

## 3. Error Taxonomy & Recovery Behavior

| Error Code | Category | Retryable? | Recovery / Fallback Behavior |
|---|---|---|---|
| `NEXUS_ERR_SCHEMA_INVALID` | Config / Spec | No | Fail fast at `SpecRegistry.loadWorkspace()` with file path, line, and Zod issue list. |
| `NEXUS_ERR_POLICY_DENIED` | Security | No | Block operation immediately, log `policy.evaluated` (`deny`), surface reason to orchestrator/user. |
| `NEXUS_ERR_APPROVAL_TIMEOUT` | HITL Gate | No | Transition node to `Cancelled`, preserve worktree for inspection, emit `approval.resolved`. |
| `NEXUS_ERR_PROVIDER_RATE_LIMIT` | Model Provider | Yes | Exponential backoff + jitter; trip circuit breaker after `N` failures and route to fallback model (unless `local_only`). |
| `NEXUS_ERR_TOOL_TIMEOUT` | Tool Execution | Yes (if `idempotent`) | Kill child process, increment `retry_count`; transition to `TimedOut` -> `Failed` if exhausted. |
| `NEXUS_ERR_VERIFICATION_FAILED` | Verifier | Yes (bounded) | Feed deterministic failure output (test/lint stderr) back to agent if `retry_count < max_retries`; else `Failed`. |
| `NEXUS_ERR_WORKTREE_CONFLICT` | Git Merge | No | Abort merge cleanly, keep branch intact, transition to `AwaitingApproval` or `conflict-resolver` task. |
| `NEXUS_ERR_ADAPTER_CAPABILITY` | Runtime Export | No | In `strict` mode, abort export with `blocked_reasons`; in `best-effort` mode, emit warning and degrade. |

### Checkpoint & Crash Recovery (`nexus resume <run-id>`)
1. Read `.nexus/runs/<run-id>/events.jsonl` sequentially and fold into the last known `RunState`.
2. Any node in `Completed` is **never** re-executed.
3. Any node left in `Running` or `Verifying` at crash time has its stale `claim` released:
   - If `worktree_path` exists and is clean/valid, re-queue as `Ready` (idempotent tools only) or prompt operator if non-idempotent side effects occurred.
4. Any node in `AwaitingApproval` remains paused until `approveGate` or `cancelRun` is called.
