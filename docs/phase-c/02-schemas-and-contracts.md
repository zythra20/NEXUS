# Phase C.2 — Canonical Schemas & Adapter Contracts

This document is the single source of truth for NEXUS data schemas and adapter interfaces (implemented in TypeScript + Zod in Phase E).

## 1. Core Enumerations & Primitives

```typescript
export type ComplexityTier = "trivial" | "standard" | "complex";
export type RiskLevel = "low" | "medium" | "high";
export type TaskStatus =
  | "Pending"
  | "Blocked"
  | "Ready"
  | "Authorized"
  | "Running"
  | "AwaitingApproval"
  | "Verifying"
  | "Completed"
  | "Failed"
  | "TimedOut"
  | "Cancelled";

export type PolicyDecision = "allow" | "deny" | "ask";
export type ExportMode = "strict" | "best-effort";
export type SupportLevel = "native_tested" | "adapter_supported" | "experimental" | "unsupported";
```

## 2. Canonical Agent, Task, Workflow, Tool & Permission Schemas

```typescript
export interface AgentSpec {
  schema_version: "nexus/agent/v1";
  id: string;                 // kebab-case unique ID
  name: string;
  version: string;            // semver
  description: string;
  category: string;           // open namespace, e.g. "code-review" or "custom/infra"
  responsibilities: string[];
  non_responsibilities: string[];
  input_contract: { required: string[]; optional?: string[] };
  output_contract: { format: "text" | "json" | "markdown"; schema_ref?: string };
  context: { required: string[]; optional?: string[]; max_tokens: number };
  capabilities: { tools: string[]; skills: string[] };
  model_hints: {
    tier: "fast" | "balanced" | "high-reasoning";
    required_features?: Array<"tool_calling" | "structured_output" | "vision" | "pdf">;
    prefer_local?: boolean;
    max_cost_usd?: number;
  };
  permission_profile: string; // e.g. "read-only" | "scoped-implementer" | "reviewer" | custom ID
  memory_scope: { read: MemoryScope[]; write: MemoryScope[] };
  delegation: { can_delegate: boolean; allowed_targets: string[] };
  execution: { timeout_seconds: number; max_retries: number; retry_backoff: "fixed" | "exponential" };
  verification: { required_checks: string[] };
  evaluation_profile?: string;
  runtime_overrides?: Record<string, Record<string, unknown>>;
}

export type MemoryScope =
  | "session" | "task" | "agent" | "project"
  | "user" | "org" | "repo_knowledge" | "eval_history";

export interface PermissionProfile {
  schema_version: "nexus/policy/v1";
  id: string;
  extends?: string;
  mode: "read-only" | "write-scoped" | "privileged";
  fs_read_allow: string[];
  fs_read_deny: string[];     // always includes .env*, **/*.pem, **/*.key, .nexus/policies/**
  fs_write_allow: string[];
  fs_write_deny: string[];    // always includes .nexus/policies/**
  cmd_allow: string[];
  cmd_deny: string[];
  network: "none" | "allowlist" | "prompt";
  network_allowlist?: string[];
  approval_required_for: Array<"destructive_git" | "external_write" | "new_dependency" | "network" | "shell_unlisted">;
}

export interface ToolContract {
  schema_version: "nexus/tool/v1";
  name: string;
  version: string;
  description: string;
  input_schema: Record<string, unknown>;  // JSON Schema
  output_schema: Record<string, unknown>; // JSON Schema
  required_permissions: string[];
  side_effects: "none" | "local_write" | "external_write" | "destructive";
  idempotent: boolean;
  timeout_ms: number;
  retry_policy: { max_retries: number; backoff_ms: number };
  audit_level: "minimal" | "full";
}

export interface TaskNode {
  id: string;
  title: string;
  status: TaskStatus;
  complexity: ComplexityTier;
  risk: RiskLevel;
  depends_on: string[];
  assigned_agent: string;
  input: Record<string, unknown>;
  acceptance_criteria: string[];
  verifiers: VerifierRule[];
  isolation: "none" | "worktree";
  worktree_path?: string;
  claim?: { owner_id: string; claimed_at: string; expires_at: string };
  timeout_s: number;
  max_retries: number;
  retry_count: number;
}

export interface VerifierRule {
  id: string;
  type: "command" | "schema" | "file_exists" | "git_diff_clean";
  command?: string;           // e.g. "pnpm test --filter @nexus/core"
  schema_ref?: string;
  required: boolean;
}

export interface WorkflowSpec {
  schema_version: "nexus/workflow/v1";
  id: string;
  version: string;
  trigger: string;
  complexity_threshold: ComplexityTier;
  nodes: Omit<TaskNode, "status" | "retry_count" | "claim" | "worktree_path">[];
  concurrency_limit: number;
  approval_gates: Array<{ before_node: string; reason: string }>;
}
```

## 3. Runtime & Provider Adapter Contracts

```typescript
export interface RuntimeCapabilities {
  runtime_id: string; // e.g. "opencode" | "copilot-vscode" | "claude-code" | "codex" | "cursor" | "windsurf" | "cline" | "roo-code" | "standalone"
  support_level: SupportLevel;
  supports_hooks: boolean;
  supports_subagents: boolean;
  supports_mcp: boolean;
  supports_permission_rules: boolean;
  supports_os_sandbox: boolean;
  max_mcp_tools?: number;
  notes?: string[];
}

export interface ExportResult {
  runtime_id: string;
  files_written: string[];
  warnings: string[];         // e.g. capability downgrades in best-effort mode
  blocked_reasons: string[];  // non-empty if ExportMode === "strict" and required capability is unsupported
}

export interface IRuntimeAdapter {
  readonly id: string;
  declareCapabilities(): RuntimeCapabilities;
  exportBundle(bundle: CanonicalBundle, targetDir: string, mode: ExportMode): Promise<ExportResult>;
  validateTarget(targetDir: string): Promise<{ valid: boolean; issues: string[] }>;
  invokeTask?(task: TaskNode, context: ContextBundle): AsyncIterable<TraceEvent>;
}

export interface IProviderAdapter {
  readonly provider_id: string;
  healthCheck(): Promise<{ healthy: boolean; latency_ms: number }>;
  listModels(): Promise<ModelCapabilityRecord[]>;
  complete(request: ModelCompletionRequest): Promise<ModelCompletionResponse>;
}
```
