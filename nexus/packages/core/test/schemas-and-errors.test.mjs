import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  NexusError,
  validateAgentSpec,
  validatePermissionProfile,
  validateToolContract,
  validateTraceEvent,
  validateWorkflowSpec,
} from "../dist/index.js";

describe("Schemas & Error Taxonomy (T-003)", () => {
  it("validates a conforming AgentSpec", () => {
    const spec = validateAgentSpec({
      schema_version: "nexus/agent/v1",
      id: "security-reviewer",
      name: "Security Reviewer",
      version: "1.0.0",
      description: "Read-only threat reviewer",
      category: "code-review",
      responsibilities: ["Review diffs"],
      non_responsibilities: ["Do not edit files"],
      input_contract: { required: ["diff_ref"] },
      output_contract: { format: "json" },
      context: { required: ["git_diff"], max_tokens: 16000 },
      capabilities: { tools: ["fs.read"], skills: [] },
      model_hints: { tier: "high-reasoning" },
      permission_profile: "reviewer",
      memory_scope: { read: ["project"], write: [] },
      delegation: { can_delegate: false, allowed_targets: [] },
      execution: { timeout_seconds: 120, max_retries: 1, retry_backoff: "exponential" },
      verification: { required_checks: ["output_schema_valid"] },
    });
    assert.equal(spec.id, "security-reviewer");
  });

  it("rejects non-kebab-case AgentSpec id with NEXUS_ERR_SCHEMA_INVALID", () => {
    assert.throws(
      () => validateAgentSpec({ schema_version: "nexus/agent/v1", id: "Bad_ID" }, "bad.yaml"),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_SCHEMA_INVALID",
    );
  });

  it("validates PermissionProfile, ToolContract, WorkflowSpec, and TraceEvent", () => {
    const policy = validatePermissionProfile({
      schema_version: "nexus/policy/v1",
      id: "read-only",
      mode: "read-only",
      fs_read_allow: ["**/*"],
      fs_read_deny: [".env*"],
      fs_write_allow: [],
      fs_write_deny: [".nexus/policies/**"],
      cmd_allow: [],
      cmd_deny: ["rm"],
      network: "none",
      approval_required_for: ["destructive_git"],
    });
    assert.equal(policy.id, "read-only");

    const tool = validateToolContract({
      schema_version: "nexus/tool/v1",
      name: "fs.read_range",
      version: "1.0.0",
      description: "Read lines from a file",
      input_schema: {},
      output_schema: {},
      required_permissions: ["fs.read"],
      side_effects: "none",
      idempotent: true,
      timeout_ms: 5000,
      retry_policy: { max_retries: 0, backoff_ms: 0 },
      audit_level: "minimal",
    });
    assert.equal(tool.idempotent, true);

    const wf = validateWorkflowSpec({
      schema_version: "nexus/workflow/v1",
      id: "fast-fix",
      version: "1.0.0",
      trigger: "manual",
      complexity_threshold: "trivial",
      concurrency_limit: 1,
      approval_gates: [],
      nodes: [
        {
          id: "n1",
          title: "Fix",
          complexity: "trivial",
          risk: "low",
          depends_on: [],
          assigned_agent: "fixer",
          input: {},
          acceptance_criteria: ["tests pass"],
          verifiers: [],
          isolation: "none",
          timeout_s: 60,
          max_retries: 1,
        },
      ],
    });
    assert.equal(wf.nodes.length, 1);

    const ev = validateTraceEvent({
      event_id: "ev-1",
      timestamp: new Date().toISOString(),
      run_id: "run-1",
      event_type: "run.started",
      payload: { trigger: "cli" },
    });
    assert.equal(ev.event_type, "run.started");
  });
});
