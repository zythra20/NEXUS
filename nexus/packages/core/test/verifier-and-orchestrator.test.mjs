import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Orchestrator,
  PolicyGate,
  ToolRegistry,
  TraceLogger,
  Verifier,
  registerCoreTools,
} from "../dist/index.js";

function initGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-orch-"));
  execFileSync("git", ["init"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "nexus@example.com"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "NEXUS Test"], { cwd: dir });
  fs.writeFileSync(path.join(dir, ".gitignore"), ".nexus/\n", "utf8");
  fs.writeFileSync(path.join(dir, "README.md"), "# Test\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir });
  return dir;
}

describe("Verifier & Orchestrator (T-012 / TC-11 / TC-12 / TC-03 / TC-06)", () => {
  it("TC-11: Verifier blocks Completed when required command fails", async () => {
    const dir = initGitRepo();
    try {
      const traceLogger = new TraceLogger(dir);
      const policyGate = new PolicyGate(dir, [], traceLogger);
      const registry = new ToolRegistry(dir, policyGate, traceLogger);
      registerCoreTools(registry);

      const workflow = {
        schema_version: "nexus/workflow/v1",
        id: "wf-verify",
        version: "1.0.0",
        trigger: "manual",
        complexity_threshold: "standard",
        concurrency_limit: 1,
        approval_gates: [],
        nodes: [
          {
            id: "node-1",
            title: "Run failing test",
            complexity: "standard",
            risk: "low",
            depends_on: [],
            assigned_agent: "coder",
            input: {},
            acceptance_criteria: ["tests pass"],
            verifiers: [
              {
                id: "check-node-exit-1",
                type: "command",
                command: "node -e process.exit(1)",
                required: true,
              },
            ],
            isolation: "none",
            timeout_s: 30,
            max_retries: 0,
          },
        ],
      };

      const orch = new Orchestrator({
        workspaceRoot: dir,
        policyGate,
        toolRegistry: registry,
        traceLogger,
        executor: async () => ({ selfReport: "All tests pass!" }),
      });

      const summary = await orch.startRun({ runId: "run-tc11", workflow });
      assert.equal(summary.status, "Failed");
      assert.equal(summary.nodes[0].status, "Failed");

      const events = traceLogger.readRun("run-tc11");
      const verEvent = events.find((e) => e.event_type === "verification.completed");
      assert.ok(verEvent);
      assert.equal(verEvent.payload.passed, false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("TC-12: resumeRun() skips Completed node-1 and re-queues interrupted Running node-2", async () => {
    const dir = initGitRepo();
    try {
      const traceLogger = new TraceLogger(dir);
      const policyGate = new PolicyGate(dir, [], traceLogger);
      const registry = new ToolRegistry(dir, policyGate, traceLogger);
      registerCoreTools(registry);

      const workflow = {
        schema_version: "nexus/workflow/v1",
        id: "wf-resume",
        version: "1.0.0",
        trigger: "manual",
        complexity_threshold: "standard",
        concurrency_limit: 1,
        approval_gates: [],
        nodes: [
          {
            id: "node-1",
            title: "Step 1",
            complexity: "trivial",
            risk: "low",
            depends_on: [],
            assigned_agent: "coder",
            input: {},
            acceptance_criteria: [],
            verifiers: [],
            isolation: "none",
            timeout_s: 30,
            max_retries: 0,
          },
          {
            id: "node-2",
            title: "Step 2",
            complexity: "trivial",
            risk: "low",
            depends_on: ["node-1"],
            assigned_agent: "coder",
            input: {},
            acceptance_criteria: [],
            verifiers: [],
            isolation: "none",
            timeout_s: 30,
            max_retries: 0,
          },
        ],
      };

      // Simulate a crash mid-run: node-1 Completed, node-2 Running
      const runId = "run-tc12";
      traceLogger.emit({
        event_id: "e1",
        timestamp: new Date().toISOString(),
        run_id: runId,
        event_type: "run.started",
        payload: {},
      });
      traceLogger.emit({
        event_id: "e2",
        timestamp: new Date().toISOString(),
        run_id: runId,
        task_id: "node-1",
        event_type: "task.transition",
        payload: { from: "Verifying", to: "Completed", retry_count: 0 },
      });
      traceLogger.emit({
        event_id: "e3",
        timestamp: new Date().toISOString(),
        run_id: runId,
        task_id: "node-2",
        event_type: "task.transition",
        payload: { from: "Authorized", to: "Running", retry_count: 0 },
      });

      const executed = [];
      const orch = new Orchestrator({
        workspaceRoot: dir,
        policyGate,
        toolRegistry: registry,
        traceLogger,
        executor: async (node) => {
          executed.push(node.id);
          return { ok: true };
        },
      });

      const summary = await orch.resumeRun(runId, workflow);
      assert.equal(summary.status, "Completed");
      assert.deepEqual(executed, ["node-2"]);
      assert.equal(summary.nodes.find((n) => n.id === "node-1").status, "Completed");
      assert.equal(summary.nodes.find((n) => n.id === "node-2").status, "Completed");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("TC-03 + TC-06 end-to-end: Orchestrator runs worktree DAG and pauses at approval gate", async () => {
    const dir = initGitRepo();
    try {
      const traceLogger = new TraceLogger(dir);
      const policyGate = new PolicyGate(dir, [], traceLogger);
      const registry = new ToolRegistry(dir, policyGate, traceLogger);
      registerCoreTools(registry);

      const workflow = {
        schema_version: "nexus/workflow/v1",
        id: "wf-e2e",
        version: "1.0.0",
        trigger: "manual",
        complexity_threshold: "complex",
        concurrency_limit: 2,
        approval_gates: [{ before_node: "node-merge-gate", reason: "Approve final step" }],
        nodes: [
          {
            id: "node-a",
            title: "Write A",
            complexity: "standard",
            risk: "low",
            depends_on: [],
            assigned_agent: "coder",
            input: {},
            acceptance_criteria: [],
            verifiers: [{ id: "exists-a", type: "file_exists", command: "a.txt", required: true }],
            isolation: "worktree",
            timeout_s: 30,
            max_retries: 0,
          },
          {
            id: "node-merge-gate",
            title: "Final gated step",
            complexity: "standard",
            risk: "high",
            depends_on: ["node-a"],
            assigned_agent: "coder",
            input: {},
            acceptance_criteria: [],
            verifiers: [],
            isolation: "none",
            timeout_s: 30,
            max_retries: 0,
          },
        ],
      };

      const orch = new Orchestrator({
        workspaceRoot: dir,
        policyGate,
        toolRegistry: registry,
        traceLogger,
        executor: async (node, ctx) => {
          if (node.id === "node-a") {
            fs.writeFileSync(path.join(ctx.worktreeDir, "a.txt"), "hello A\n", "utf8");
            execFileSync("git", ["add", "a.txt"], { cwd: ctx.worktreeDir });
            execFileSync("git", ["commit", "-m", "add a.txt"], { cwd: ctx.worktreeDir });
          }
          return { ok: true };
        },
      });

      const paused = await orch.startRun({ runId: "run-e2e", workflow });
      assert.equal(paused.status, "AwaitingApproval");
      assert.equal(paused.nodes.find((n) => n.id === "node-a").status, "Completed");
      assert.equal(paused.nodes.find((n) => n.id === "node-merge-gate").status, "AwaitingApproval");
      assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "hello A\n");

      const done = await orch.approveGate("run-e2e", "node-merge-gate", "lead-eng");
      assert.equal(done.status, "Completed");
      assert.equal(done.nodes.find((n) => n.id === "node-merge-gate").status, "Completed");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
