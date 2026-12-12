import { NexusError } from "./errors.js";
import type { ValidationIssue } from "./errors.js";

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

export type MemoryScope =
  | "session"
  | "task"
  | "agent"
  | "project"
  | "user"
  | "org"
  | "repo_knowledge"
  | "eval_history";

export type TraceEventType =
  | "run.started"
  | "run.completed"
  | "run.failed"
  | "run.resumed"
  | "task.transition"
  | "task.claimed"
  | "task.worktree_created"
  | "policy.evaluated"
  | "approval.requested"
  | "approval.resolved"
  | "context.assembled"
  | "model.routed"
  | "tool.invoked"
  | "verification.completed"
  | "error.raised";

export interface AgentSpec {
  schema_version: "nexus/agent/v1";
  id: string;
  name: string;
  version: string;
  description: string;
  category: string;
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
  permission_profile: string;
  memory_scope: { read: MemoryScope[]; write: MemoryScope[] };
  delegation: { can_delegate: boolean; allowed_targets: string[] };
  execution: { timeout_seconds: number; max_retries: number; retry_backoff: "fixed" | "exponential" };
  verification: { required_checks: string[] };
  evaluation_profile?: string;
  runtime_overrides?: Record<string, Record<string, unknown>>;
}

export interface PermissionProfile {
  schema_version: "nexus/policy/v1";
  id: string;
  extends?: string;
  mode: "read-only" | "write-scoped" | "privileged";
  fs_read_allow: string[];
  fs_read_deny: string[];
  fs_write_allow: string[];
  fs_write_deny: string[];
  cmd_allow: string[];
  cmd_deny: string[];
  network: "none" | "allowlist" | "prompt";
  network_allowlist?: string[];
  approval_required_for: Array<
    "destructive_git" | "external_write" | "new_dependency" | "network" | "shell_unlisted"
  >;
}

export interface ToolContract {
  schema_version: "nexus/tool/v1";
  name: string;
  version: string;
  description: string;
  input_schema: Record<string, unknown>;
  output_schema: Record<string, unknown>;
  required_permissions: string[];
  side_effects: "none" | "local_write" | "external_write" | "destructive";
  idempotent: boolean;
  timeout_ms: number;
  retry_policy: { max_retries: number; backoff_ms: number };
  audit_level: "minimal" | "full";
}

export interface VerifierRule {
  id: string;
  type: "command" | "schema" | "file_exists" | "git_diff_clean";
  command?: string;
  schema_ref?: string;
  required: boolean;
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

export interface WorkflowSpec {
  schema_version: "nexus/workflow/v1";
  id: string;
  version: string;
  trigger: string;
  complexity_threshold: ComplexityTier;
  nodes: Array<Omit<TaskNode, "status" | "retry_count" | "claim" | "worktree_path">>;
  concurrency_limit: number;
  approval_gates: Array<{ before_node: string; reason: string }>;
}

export interface TraceEvent {
  event_id: string;
  timestamp: string;
  run_id: string;
  task_id?: string;
  workflow_id?: string;
  agent_id?: string;
  agent_version?: string;
  event_type: TraceEventType;
  payload: Record<string, unknown>;
}

const VALID_MEMORY_SCOPES = new Set([
  "session", "task", "agent", "project", "user", "org", "repo_knowledge", "eval_history",
]);
const VALID_TASK_STATUSES = new Set([
  "Pending", "Blocked", "Ready", "Authorized", "Running",
  "AwaitingApproval", "Verifying", "Completed", "Failed", "TimedOut", "Cancelled",
]);
const VALID_TRACE_TYPES = new Set([
  "run.started", "run.completed", "run.failed", "run.resumed",
  "task.transition", "task.claimed", "task.worktree_created",
  "policy.evaluated", "approval.requested", "approval.resolved",
  "context.assembled", "model.routed", "tool.invoked",
  "verification.completed", "error.raised",
]);

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function assertString(obj: Record<string, unknown>, key: string, issues: ValidationIssue[], prefix = ""): void {
  const v = obj[key];
  if (typeof v !== "string" || v.trim().length === 0) {
    issues.push({ path: `${prefix}${key}`, message: "must be a non-empty string" });
  }
}

function assertStringArray(obj: Record<string, unknown>, key: string, issues: ValidationIssue[], prefix = ""): void {
  const v = obj[key];
  if (!Array.isArray(v) || !v.every((item) => typeof item === "string")) {
    issues.push({ path: `${prefix}${key}`, message: "must be an array of strings" });
  }
}

function failIfIssues(kind: string, filePath: string, issues: ValidationIssue[]): void {
  if (issues.length > 0) {
    const summary = issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", `Invalid ${kind} (${filePath}): ${summary}`, {
      details: { kind, filePath, issues },
    });
  }
}

export function validateAgentSpec(raw: unknown, filePath = "<memory>"): AgentSpec {
  const issues: ValidationIssue[] = [];
  if (!isRecord(raw)) {
    failIfIssues("AgentSpec", filePath, [{ path: "$", message: "must be an object" }]);
    throw new Error("unreachable");
  }
  if (raw.schema_version !== "nexus/agent/v1") {
    issues.push({ path: "schema_version", message: 'must equal "nexus/agent/v1"' });
  }
  assertString(raw, "id", issues);
  if (typeof raw.id === "string" && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(raw.id)) {
    issues.push({ path: "id", message: "must be kebab-case" });
  }
  assertString(raw, "name", issues);
  assertString(raw, "version", issues);
  assertString(raw, "description", issues);
  assertString(raw, "category", issues);
  assertStringArray(raw, "responsibilities", issues);
  assertStringArray(raw, "non_responsibilities", issues);
  assertString(raw, "permission_profile", issues);

  if (!isRecord(raw.input_contract)) {
    issues.push({ path: "input_contract", message: "must be an object" });
  } else {
    assertStringArray(raw.input_contract, "required", issues, "input_contract.");
  }

  if (!isRecord(raw.output_contract)) {
    issues.push({ path: "output_contract", message: "must be an object" });
  } else if (!["text", "json", "markdown"].includes(String(raw.output_contract.format))) {
    issues.push({ path: "output_contract.format", message: 'must be "text" | "json" | "markdown"' });
  }

  if (!isRecord(raw.context)) {
    issues.push({ path: "context", message: "must be an object" });
  } else {
    assertStringArray(raw.context, "required", issues, "context.");
    if (typeof raw.context.max_tokens !== "number" || raw.context.max_tokens <= 0) {
      issues.push({ path: "context.max_tokens", message: "must be a positive number" });
    }
  }

  if (!isRecord(raw.capabilities)) {
    issues.push({ path: "capabilities", message: "must be an object" });
  } else {
    assertStringArray(raw.capabilities, "tools", issues, "capabilities.");
    assertStringArray(raw.capabilities, "skills", issues, "capabilities.");
  }

  if (!isRecord(raw.model_hints)) {
    issues.push({ path: "model_hints", message: "must be an object" });
  } else if (!["fast", "balanced", "high-reasoning"].includes(String(raw.model_hints.tier))) {
    issues.push({ path: "model_hints.tier", message: 'must be "fast" | "balanced" | "high-reasoning"' });
  }

  if (!isRecord(raw.memory_scope)) {
    issues.push({ path: "memory_scope", message: "must be an object" });
  } else {
    for (const dir of ["read", "write"]) {
      const arr = raw.memory_scope[dir];
      if (!Array.isArray(arr) || !arr.every((s) => typeof s === "string" && VALID_MEMORY_SCOPES.has(s))) {
        issues.push({ path: `memory_scope.${dir}`, message: "must be an array of valid MemoryScope values" });
      }
    }
  }

  if (!isRecord(raw.delegation)) {
    issues.push({ path: "delegation", message: "must be an object" });
  } else {
    if (typeof raw.delegation.can_delegate !== "boolean") {
      issues.push({ path: "delegation.can_delegate", message: "must be boolean" });
    }
    assertStringArray(raw.delegation, "allowed_targets", issues, "delegation.");
  }

  if (!isRecord(raw.execution)) {
    issues.push({ path: "execution", message: "must be an object" });
  } else {
    if (typeof raw.execution.timeout_seconds !== "number" || raw.execution.timeout_seconds <= 0) {
      issues.push({ path: "execution.timeout_seconds", message: "must be > 0" });
    }
    if (typeof raw.execution.max_retries !== "number" || raw.execution.max_retries < 0) {
      issues.push({ path: "execution.max_retries", message: "must be >= 0" });
    }
    if (!["fixed", "exponential"].includes(String(raw.execution.retry_backoff))) {
      issues.push({ path: "execution.retry_backoff", message: 'must be "fixed" | "exponential"' });
    }
  }

  if (!isRecord(raw.verification)) {
    issues.push({ path: "verification", message: "must be an object" });
  } else {
    assertStringArray(raw.verification, "required_checks", issues, "verification.");
  }

  failIfIssues("AgentSpec", filePath, issues);
  return raw as unknown as AgentSpec;
}

export function validatePermissionProfile(raw: unknown, filePath = "<memory>"): PermissionProfile {
  const issues: ValidationIssue[] = [];
  if (!isRecord(raw)) {
    failIfIssues("PermissionProfile", filePath, [{ path: "$", message: "must be an object" }]);
    throw new Error("unreachable");
  }
  if (raw.schema_version !== "nexus/policy/v1") {
    issues.push({ path: "schema_version", message: 'must equal "nexus/policy/v1"' });
  }
  assertString(raw, "id", issues);
  if (!["read-only", "write-scoped", "privileged"].includes(String(raw.mode))) {
    issues.push({ path: "mode", message: 'must be "read-only" | "write-scoped" | "privileged"' });
  }
  assertStringArray(raw, "fs_read_allow", issues);
  assertStringArray(raw, "fs_read_deny", issues);
  assertStringArray(raw, "fs_write_allow", issues);
  assertStringArray(raw, "fs_write_deny", issues);
  assertStringArray(raw, "cmd_allow", issues);
  assertStringArray(raw, "cmd_deny", issues);
  if (!["none", "allowlist", "prompt"].includes(String(raw.network))) {
    issues.push({ path: "network", message: 'must be "none" | "allowlist" | "prompt"' });
  }
  assertStringArray(raw, "approval_required_for", issues);

  failIfIssues("PermissionProfile", filePath, issues);
  return raw as unknown as PermissionProfile;
}

export function validateWorkflowSpec(raw: unknown, filePath = "<memory>"): WorkflowSpec {
  const issues: ValidationIssue[] = [];
  if (!isRecord(raw)) {
    failIfIssues("WorkflowSpec", filePath, [{ path: "$", message: "must be an object" }]);
    throw new Error("unreachable");
  }
  if (raw.schema_version !== "nexus/workflow/v1") {
    issues.push({ path: "schema_version", message: 'must equal "nexus/workflow/v1"' });
  }
  assertString(raw, "id", issues);
  assertString(raw, "version", issues);
  assertString(raw, "trigger", issues);
  if (!["trivial", "standard", "complex"].includes(String(raw.complexity_threshold))) {
    issues.push({ path: "complexity_threshold", message: 'must be "trivial" | "standard" | "complex"' });
  }
  if (typeof raw.concurrency_limit !== "number" || raw.concurrency_limit < 1) {
    issues.push({ path: "concurrency_limit", message: "must be >= 1" });
  }
  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) {
    issues.push({ path: "nodes", message: "must be a non-empty array" });
  } else {
    raw.nodes.forEach((n, idx) => {
      if (!isRecord(n)) {
        issues.push({ path: `nodes[${idx}]`, message: "must be an object" });
      } else {
        assertString(n, "id", issues, `nodes[${idx}].`);
        assertString(n, "assigned_agent", issues, `nodes[${idx}].`);
        assertStringArray(n, "depends_on", issues, `nodes[${idx}].`);
      }
    });
  }
  failIfIssues("WorkflowSpec", filePath, issues);
  return raw as unknown as WorkflowSpec;
}

export function validateToolContract(raw: unknown, filePath = "<memory>"): ToolContract {
  const issues: ValidationIssue[] = [];
  if (!isRecord(raw)) {
    failIfIssues("ToolContract", filePath, [{ path: "$", message: "must be an object" }]);
    throw new Error("unreachable");
  }
  if (raw.schema_version !== "nexus/tool/v1") {
    issues.push({ path: "schema_version", message: 'must equal "nexus/tool/v1"' });
  }
  assertString(raw, "name", issues);
  assertString(raw, "version", issues);
  assertString(raw, "description", issues);
  assertStringArray(raw, "required_permissions", issues);
  if (!["none", "local_write", "external_write", "destructive"].includes(String(raw.side_effects))) {
    issues.push({ path: "side_effects", message: "invalid side_effects" });
  }
  if (typeof raw.idempotent !== "boolean") {
    issues.push({ path: "idempotent", message: "must be boolean" });
  }
  if (typeof raw.timeout_ms !== "number" || raw.timeout_ms <= 0) {
    issues.push({ path: "timeout_ms", message: "must be > 0" });
  }
  failIfIssues("ToolContract", filePath, issues);
  return raw as unknown as ToolContract;
}

export function validateTraceEvent(raw: unknown, filePath = "<memory>"): TraceEvent {
  const issues: ValidationIssue[] = [];
  if (!isRecord(raw)) {
    failIfIssues("TraceEvent", filePath, [{ path: "$", message: "must be an object" }]);
    throw new Error("unreachable");
  }
  assertString(raw, "event_id", issues);
  assertString(raw, "timestamp", issues);
  assertString(raw, "run_id", issues);
  if (typeof raw.event_type !== "string" || !VALID_TRACE_TYPES.has(raw.event_type)) {
    issues.push({ path: "event_type", message: "invalid TraceEventType" });
  }
  if (!isRecord(raw.payload)) {
    issues.push({ path: "payload", message: "must be an object" });
  }
  failIfIssues("TraceEvent", filePath, issues);
  return raw as unknown as TraceEvent;
}

export function isValidTaskStatus(status: string): status is TaskStatus {
  return VALID_TASK_STATUSES.has(status);
}
