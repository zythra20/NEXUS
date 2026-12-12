import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ClaimLeaseManager,
  DagScheduler,
  NexusError,
  TraceLogger,
  transitionTaskNode,
} from "../dist/index.js";

function makeWorkflow(overrides = {}) {
  return {
    schema_version: "nexus/workflow/v1",
    id: "wf-test",
    version: "1.0.0",
    trigger: "manual",
    complexity_threshold: "standard",
    concurrency_limit: 2,
    approval_gates: [],
    nodes: [
      {
        id: "node-1",
        title: "Plan",
        complexity: "trivial",
        risk: "low",
        depends_on: [],
        assigned_agent: "planner",
        input: {},
        acceptance_criteria: ["plan ready"],
        verifiers: [],
        isolation: "none",
        timeout_s: 60,
        max_retries: 1,
      },
      {
        id: "node-2",
        title: "Deploy",
        complexity: "standard",
        risk: "high",
        depends_on: ["node-1"],
        assigned_agent: "coder",
        input: {},
        acceptance_criteria: ["deployed"],
        verifiers: [],
        isolation: "none",
        timeout_s: 60,
        max_retries: 1,
      },
    ],
    ...overrides,
  };
}

describe("TaskNode FSM, ClaimLeaseManager & DagScheduler (T-010 / TC-06)", () => {
  it("enforces legal FSM transitions and rejects illegal transitions", () => {
    const node = {
      id: "n1",
      title: "T",
      status: "Pending",
      complexity: "trivial",
      risk: "low",
      depends_on: [],
      assigned_agent: "coder",
      input: {},
      acceptance_criteria: [],
      verifiers: [],
      isolation: "none",
      timeout_s: 30,
      max_retries: 1,
      retry_count: 0,
    };

    transitionTaskNode(node, "Ready");
    transitionTaskNode(node, "Authorized");
    transitionTaskNode(node, "Running");
    assert.throws(
      () => transitionTaskNode(node, "Completed"),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_SCHEMA_INVALID",
    );
    transitionTaskNode(node, "Verifying");
    transitionTaskNode(node, "Completed");
    assert.equal(node.status, "Completed");
  });

  it("acquires, conflicts, and reclaims expired ClaimLeases", () => {
    const mgr = new ClaimLeaseManager();
    const node = {
      id: "n1",
      title: "T",
      status: "Authorized",
      complexity: "trivial",
      risk: "low",
      depends_on: [],
      assigned_agent: "coder",
      input: {},
      acceptance_criteria: [],
      verifiers: [],
      isolation: "none",
      timeout_s: 30,
      max_retries: 1,
      retry_count: 0,
    };

    const t0 = 1_700_000_000_000;
    mgr.acquire(node, "worker-a", 5000, "run-1", t0);
    assert.throws(
      () => mgr.acquire(node, "worker-b", 5000, "run-1", t0 + 1000),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_PERSISTENCE",
    );

    const reclaimed = mgr.reclaimExpired([node], t0 + 6000);
    assert.deepEqual(reclaimed, ["n1"]);
    assert.equal(node.claim, undefined);
    mgr.acquire(node, "worker-b", 5000, "run-1", t0 + 6000);
    assert.equal(node.claim.owner_id, "worker-b");
  });

  it("rejects cyclic DAGs", () => {
    const cyclic = makeWorkflow({
      nodes: [
        {
          id: "a",
          title: "A",
          complexity: "trivial",
          risk: "low",
          depends_on: ["b"],
          assigned_agent: "coder",
          input: {},
          acceptance_criteria: [],
          verifiers: [],
          isolation: "none",
          timeout_s: 30,
          max_retries: 1,
        },
        {
          id: "b",
          title: "B",
          complexity: "trivial",
          risk: "low",
          depends_on: ["a"],
          assigned_agent: "coder",
          input: {},
          acceptance_criteria: [],
          verifiers: [],
          isolation: "none",
          timeout_s: 30,
          max_retries: 1,
        },
      ],
    });

    assert.throws(
      () => new DagScheduler(cyclic, "run-cycle"),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_SCHEMA_INVALID",
    );
  });

  it("TC-06: pauses at AwaitingApproval gate and resumes only after approveGate()", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-dag-"));
    try {
      const traceLogger = new TraceLogger(tmpDir);
      const wf = makeWorkflow({
        approval_gates: [{ before_node: "node-2", reason: "High-risk deployment" }],
      });
      const scheduler = new DagScheduler(wf, "run-tc06", traceLogger);

      const firstBatch = scheduler.getRunnableNodes();
      assert.deepEqual(
        firstBatch.map((n) => n.id),
        ["node-1"],
      );

      const n1 = scheduler.getNode("node-1");
      transitionTaskNode(n1, "Authorized", { traceLogger, runId: "run-tc06" });
      transitionTaskNode(n1, "Running", { traceLogger, runId: "run-tc06" });
      transitionTaskNode(n1, "Verifying", { traceLogger, runId: "run-tc06" });
      transitionTaskNode(n1, "Completed", { traceLogger, runId: "run-tc06" });

      // Now node-2 becomes Ready, hits approval gate, transitions to AwaitingApproval
      const secondBatch = scheduler.getRunnableNodes();
      assert.equal(secondBatch.length, 0);
      assert.equal(scheduler.getNode("node-2").status, "AwaitingApproval");

      // Only after approveGate() does node-2 become Authorized
      scheduler.approveGate("node-2", "human-reviewer");
      assert.equal(scheduler.getNode("node-2").status, "Authorized");

      const events = traceLogger.readRun("run-tc06");
      assert.ok(events.some((e) => e.event_type === "approval.requested"));
      assert.ok(events.some((e) => e.event_type === "approval.resolved"));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
