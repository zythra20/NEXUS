# Phase B.2 — Core Domain Model & Canonical Agent Specification

## 1. Core Domain Model

```mermaid
classDiagram
    class AgentSpec {
        +string id
        +string version
        +string category
        +Contract inputContract
        +Contract outputContract
        +string[] tools
        +string[] skills
        +PermissionProfileId permissionProfile
        +ModelHints modelHints
    }
    class WorkflowSpec {
        +string id
        +string pattern
        +WorkflowStep[] steps
        +ApprovalGate[] gates
    }
    class TaskNode {
        +string id
        +string status
        +string[] dependsOn
        +string assignedAgentId
        +string worktreePath
        +VerificationRule[] verifiers
    }
    class PermissionProfile {
        +string id
        +string mode
        +string[] fsRead
        +string[] fsWrite
        +string[] cmdAllow
        +string[] cmdDeny
        +boolean network
    }
    class ExecutionTrace {
        +string runId
        +string taskId
        +TraceEvent[] events
    }

    WorkflowSpec "1" *-- "many" TaskNode
    TaskNode --> AgentSpec : assignedTo
    AgentSpec --> PermissionProfile : boundTo
    TaskNode --> ExecutionTrace : emits
```

## 2. Canonical Agent Specification Schema (v1)

Agents are defined in `.nexus/agents/<agent-id>.yaml` (or JSON) and validated via JSON Schema / Zod:

```yaml
schema_version: "nexus/agent/v1"
id: "security-reviewer"
name: "Security Reviewer"
version: "1.0.0"
description: "Performs read-only threat and vulnerability analysis on code diffs."
category: "code-review" # Extensible string; not a closed enum

responsibilities:
  - "Inspect changed files for injection, auth, secret, and trust-boundary issues."
  - "Produce structured findings with file, line, severity, and remediation."

non_responsibilities:
  - "Do not modify source files directly."
  - "Do not approve or merge pull requests."

input_contract:
  required: ["diff_ref", "target_paths"]
  optional: ["threat_model_ref"]

output_contract:
  format: "json"
  schema_ref: "nexus/schemas/review-findings/v1"

context:
  required: ["git_diff", "repo_map"]
  optional: ["security_policy"]
  max_tokens: 32000

capabilities:
  tools: ["fs.read", "git.diff", "ast.query"]
  skills: ["owasp-checklist"]

model_hints:
  tier: "high-reasoning"
  required_features: ["structured_output"]
  prefer_local: false

permission_profile: "read-only-reviewer"

memory_scope:
  read: ["project", "repo_knowledge"]
  write: []

delegation:
  can_delegate: false
  allowed_targets: []

execution:
  timeout_seconds: 180
  max_retries: 1
  retry_backoff: "exponential"

verification:
  required_checks: ["output_schema_valid"]

evaluation_profile: "evals/security-reviewer.yaml"

runtime_overrides:
  claude_code:
    disallowedTools: ["Edit", "Write", "Bash"]
  roo_code:
    groups: ["read"]
```

## 3. Flexible Capability Taxonomy

Categories are **open namespaces** (`core/*` or custom `<org>/<domain>`). Core ships with taxonomy conventions, not hard-coded limits:
- `orchestration`, `research`, `exploration`, `architecture`, `specification`, `implementation`, `review`, `testing`, `debugging`, `documentation`, `data`, `devops`, `product-ux`, and user-defined `custom/*`.
- Users add new agents or categories by dropping a valid `AgentSpec` into `.nexus/agents/` or installing a plugin package; the `SpecRegistry` discovers and validates them dynamically without core code changes.

## 4. Agent Lifecycle

`Discover -> Validate -> Configure -> Authorize -> Initialize -> Execute -> Verify -> Record -> Evaluate -> Retire/Update`

- **Discover:** Scan `.nexus/agents/`, user global `~/.nexus/agents/`, and registered plugins.
- **Validate:** Check `schema_version`, I/O contracts, and circular delegation rules.
- **Configure:** Merge project overrides (`.nexus/custom/`) and resolve model hints via `ModelRouter`.
- **Authorize:** Bind `PermissionProfile` intersected with active `TaskScope`; fail closed if requested tools exceed profile.
- **Initialize:** Assemble budgeted context and allocate isolated worktree (if write-capable).
- **Execute:** Run via selected `RuntimeAdapter` or `ProviderAdapter` under timeout/token limits.
- **Verify:** Run deterministic `required_checks` independently of agent output.
- **Record:** Persist trace events, artifacts, and metrics to `.nexus/traces/`.
- **Evaluate:** Optional offline/CI benchmark scoring (`with` vs `without` capability).
- **Retire/Update:** Semantic versioning (`major.minor.patch`) with deprecation warnings and migration hooks.

## 5. Supported Collaboration Patterns

| Pattern | When Useful | Key Risks | Completion Criteria |
|---|---|---|---|
| **Sequential Handoff** | Linear SDLC (`spec -> plan -> implement -> verify`) | Context loss between steps | Downstream node receives valid `output_contract` |
| **Parallel Independent** | Multi-file/module work, multi-repo search | Merge conflicts, duplicate work | All branches pass individual + integration verifiers |
| **Hierarchical / Supervisor-Worker** | Complex decomposition with dynamic re-planning | Orchestrator bottleneck, chatter | Supervisor verifies all child `TaskNode` criteria |
| **Planner-Executor-Verifier** | High-rigor changes requiring independent checks | Extra latency/cost | Verifier confirms deterministic pass without self-grading |
| **Debate / Council** | High-stakes architecture or ambiguous trade-offs | 3x–5x token cost | Synthesizer resolves weighted arguments with evidence |
| **Human-in-the-Loop (HITL)** | Destructive ops, external writes, ambiguous specs | Workflow stalls waiting for user | Explicit signed approval event recorded in trace |
