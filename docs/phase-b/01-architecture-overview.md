# Phase B.1 — Architecture Overview, Diagrams & Design Review

## 1. Vision, Scope, Goals, and Non-Goals

### Vision
NEXUS is a **modular, runtime-neutral, provider-neutral AI agent engineering platform**. It treats agents, skills, workflows, policies, context, and evaluations as versioned, composable engineering artifacts rather than ad-hoc prompts.

### Goals
1. **Minimal, Typed Core:** A small TypeScript core (`nexus-core`) managing canonical specs, task DAGs, state transitions, permission gates, and execution traces.
2. **Multi-Runtime Portability:** Export and bridge canonical definitions to OpenCode, GitHub Copilot / VS Code, Claude Code, OpenAI Codex, Cursor, Windsurf, Cline, Roo Code, and Standalone CLI/API via explicit capability-aware adapters.
3. **Least-Privilege Security:** Deterministic policy enforcement outside the LLM, strict untrusted-data boundaries, and explicit human approval gates.
4. **Evidence-Gated Completion:** Tasks are verified by deterministic checks (tests, typechecks, linters, schemas, git diffs) rather than agent self-reporting.
5. **Progressive Complexity:** Simple tasks execute via a single agent; complex tasks scale to spec-driven, parallel, or multi-agent workflows.

### Non-Goals (Explicitly Excluded from v1)
- Building a proprietary IDE or replacing VS Code / Cursor / Windsurf / OpenCode.
- Requiring an external vector database, Neo4j, or Dolt server to run the core.
- Hard-coding a fixed "Pantheon" of agents; all roles are user-extensible via schemas.
- Claiming OS-level sandboxing where the host runtime does not enforce one.

## 2. System Context Diagram

```mermaid
flowchart TB
    Dev["Developer / Engineering Team"] -->|"CLI, IDE, or API"| Runtimes["Target Runtimes (OpenCode, Claude Code, Codex, Copilot, Cursor, Windsurf, Cline, Roo Code, Standalone)"]
    Runtimes <-->|"Adapters & MCP Bridge"| NEXUS["NEXUS Core Platform (TypeScript)"]
    NEXUS -->|"Model Router"| Providers["LLM Providers (Cloud APIs & Local Models)"]
    NEXUS -->|"Read/Write Scoped"| Repo["Target Git Repository & Worktrees"]
    NEXUS <-->|"Sidecar Protocol (CLI/MCP)"| Sidecars["Optional Python Sidecars (AST Graph, Evals, ML)"]
    NEXUS -->|"Traces & Artifacts"| Store["Local State Store (.nexus/ SQLite + JSONL)"]
```

## 3. Component / Container Architecture

```mermaid
flowchart LR
    subgraph Core["NEXUS Core (TypeScript / Node.js 22+)"]
        Spec["Spec Registry & Validator (Zod/JSON Schema)"]
        Orch["Orchestrator (DAG + State Machine)"]
        Policy["Permission & Policy Gate"]
        Ctx["Context Assembler & Budgeter"]
        Mem["Scoped Memory Manager"]
        Router["Model Router & Circuit Breaker"]
        Trace["Trace & Audit Logger"]
    end

    subgraph Adapters["Extension & Adapter Layer"]
        RT["Runtime Adapters (9 Targets + Plugin SDK)"]
        Prov["Provider Adapters (OpenAI, Anthropic, Google, Local)"]
        Conn["Tool & MCP Connectors"]
    end

    subgraph Optional["Optional Python Sidecars"]
        Graph["AST/Knowledge Graph Indexer"]
        Eval["Isolated Sandbox Eval Runner"]
    end

    Spec --> Orch
    Orch --> Policy
    Orch --> Ctx
    Ctx --> Mem
    Orch --> Router
    Policy --> Trace
    Orch --> Trace
    Router --> Prov
    Policy --> Conn
    RT <--> Core
    Ctx -.-> Graph
    Orch -.-> Eval
```

## 4. End-to-End Task Data-Flow Diagram

```mermaid
sequenceDiagram
    participant U as Human / Trigger
    participant O as Orchestrator
    participant P as Policy Gate
    participant C as Context Assembler
    participant R as Model Router
    participant A as Agent / Runtime Adapter
    participant V as Verifier

    U->>O: Submit Task Request
    O->>O: Classify Complexity & Clarify Ambiguity
    O->>O: Build Task DAG & Select Workflow
    O->>P: Authorize Agent Profile & Tool Scopes
    P-->>O: Capability Token (Scoped)
    O->>C: Assemble Budgeted Context (Repo Map, Specs, Memory)
    C-->>O: Provenance-Tagged Context Bundle
    O->>R: Route Model (Task + Policy + Budget)
    R-->>O: Selected Model + Fallback Chain
    O->>A: Execute Bounded Subtask
    A-->>P: Request Sensitive Tool / Write Action
    P->>U: Approval Gate (if required by policy)
    U-->>P: Approve / Deny
    A-->>O: Subtask Output + Artifacts
    O->>V: Run Deterministic Verification (Tests/Lint/Diff)
    V-->>O: Verification Evidence (Pass/Fail)
    O-->>U: Final Report with Evidence & Trace ID
```

## 5. Answers to the 17 Final Design Review Questions

1. **Smallest useful NEXUS core?** Schema validator, single/DAG task state machine, permission policy gate, model router interface, trace logger, and Standalone CLI adapter.
2. **Core vs. plugins/adapters?** Core owns domain schemas, orchestration state machine, policy evaluation, context budgeting, and trace format. Plugins/adapters own runtime exports (`.claude/`, `.cursor/`, etc.), LLM provider SDKs, MCP connectors, AST graph sidecars, and container evals.
3. **Defining arbitrary agents without modifying core?** Declarative YAML/JSON Agent Specifications validated against a versioned JSON Schema and registered via `.nexus/agents/` or plugin packages.
4. **Validating agent capabilities and permissions?** Static schema validation at load time + runtime `PolicyGate` intersecting `(AgentProfile ∩ TaskScope ∩ WorkspacePolicy)` before every tool invocation.
5. **Avoiding unnecessary multi-agent overhead?** A complexity classifier routes trivial/single-file tasks to a single agent; multi-agent delegation requires explicit subtask boundaries, non-overlapping file/worktree scopes, and a declared handoff contract.
6. **Isolating parallel tasks and resolving conflicts?** Git worktrees per parallel write-capable task (`.nexus/worktrees/<task-id>`), atomic task claims with TTL leases, and a deterministic merge/verification step before integration.
7. **Keeping context relevant and within budget?** Progressive disclosure: repo map / AST graph summary first, on-demand symbol/file slices second, hard token budgets per slot, deduplication, and provenance tagging.
8. **Handling memory freshness, provenance, privacy, and conflicts?** 8 distinct memory scopes with explicit owners, TTLs/invalidation hooks (e.g., git commit hash), source provenance, PII/secret redaction before persistence, and precedence rules (`User Explicit > Verified Code/Tool > Project Spec > Session Memory`).
9. **Preventing tools from exceeding agent authority?** Skills are prompt-only procedures and grant zero authority. Every tool call passes through `PolicyGate` checking filesystem globs, command allowlists, network policy, and approval requirements.
10. **Working across runtimes with different capabilities?** A declarative **Capability Compatibility Matrix** per adapter: adapters compile portable specs into native formats and transparently warn/degrade (or block if `strict`) when a host lacks hooks, subagents, or sandboxes.
11. **Selecting, evaluating, and replacing models?** Capability-based `ModelRouter` matching task requirements (reasoning, coding, vision, context window, cost, privacy/local-only) with circuit breakers, fallbacks, and A/B eval benchmarks.
12. **Safely resuming failed workflows?** Append-only event log + state checkpoints after every node transition; idempotent tool contracts and worktree state allow resuming from the last verified checkpoint without re-running completed nodes.
13. **Verifying success independently of agent self-reporting?** Mandatory `Verifier` step executing deterministic checks (exit codes of tests, typechecks, linters, schema validators, expected file diffs) before transitioning a task to `COMPLETED`.
14. **Inspecting and reproducing execution decisions?** Every run emits a structured JSONL trace recording task ID, agent version, model selected (with routing reason), context hashes, tool calls, policy decisions, approvals, and verification evidence.
15. **Deliberately excluded from first release?** Multi-node distributed execution, hosted SaaS dashboard, mandatory vector/graph databases, and unverified runtime adapters.
16. **Largest technical risks & testing strategy?** Runtime config drift (mitigated by adapter contract tests), prompt injection (adversarial security tests), and eval leakage (isolated Docker/worktree evals).
17. **Reference repo synthesis?** Adopted patterns from all 10 repos (see [Reference Research Matrix](../phase-a/02-reference-research-matrix.md)) while rejecting tight runtime lock-in, heavy external DB dependencies in core, and bloated pre-bundled agent catalogs.
