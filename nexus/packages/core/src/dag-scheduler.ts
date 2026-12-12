import { NexusError } from "./errors.js";
import type { TaskNode, WorkflowSpec } from "./schemas.js";
import { transitionTaskNode } from "./task-fsm.js";
import type { TraceLogger } from "./trace-logger.js";

export class DagScheduler {
  private readonly workflow;
  private readonly runId;
  private readonly traceLogger;
  private readonly nodes;
  private readonly nodeMap;
  private readonly approvedGates;

  constructor(workflow: WorkflowSpec, runId: string, traceLogger?: TraceLogger) {
    this.workflow = workflow;
    this.runId = runId;
    this.traceLogger = traceLogger;
    this.approvedGates = new Set<string>();
    this.validateDag(workflow);

    this.nodes = workflow.nodes.map((n) => ({
      ...n,
      status: n.depends_on.length === 0 ? ("Ready" as const) : ("Blocked" as const),
      retry_count: 0,
    }));
    this.nodeMap = new Map<string, TaskNode>(this.nodes.map((n) => [n.id, n]));
  }

  private validateDag(workflow: WorkflowSpec): void {
    const ids = new Set<string>();
    for (const n of workflow.nodes) {
      if (ids.has(n.id)) {
        throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", `Duplicate TaskNode id "${n.id}" in workflow "${workflow.id}"`);
      }
      ids.add(n.id);
    }

    for (const n of workflow.nodes) {
      for (const dep of n.depends_on) {
        if (!ids.has(dep)) {
          throw new NexusError(
            "NEXUS_ERR_SCHEMA_INVALID",
            `TaskNode "${n.id}" depends on unknown node "${dep}"`,
          );
        }
      }
    }

    const state = new Map<string, 0 | 1 | 2>();
    const visit = (id: string): void => {
      const s = state.get(id) ?? 0;
      if (s === 1) {
        throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", `Cycle detected in workflow "${workflow.id}" at "${id}"`);
      }
      if (s === 2) return;
      state.set(id, 1);
      const node = workflow.nodes.find((n) => n.id === id);
      if (node) {
        for (const dep of node.depends_on) visit(dep);
      }
      state.set(id, 2);
    };

    for (const n of workflow.nodes) visit(n.id);
  }

  getNodes(): TaskNode[] {
    return this.nodes;
  }

  getNode(nodeId: string): TaskNode {
    const node = this.nodeMap.get(nodeId);
    if (!node) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `TaskNode not found: ${nodeId}`);
    }
    return node;
  }

  refreshReadyNodes(): TaskNode[] {
    const newlyReady: TaskNode[] = [];
    for (const node of this.nodes) {
      if (node.status === "Blocked" || node.status === "Pending") {
        const depsDone = node.depends_on.every((depId) => this.getNode(depId).status === "Completed");
        if (depsDone) {
          transitionTaskNode(node, "Ready", {
            traceLogger: this.traceLogger,
            runId: this.runId,
            reason: "All dependencies completed",
          });
          newlyReady.push(node);
        }
      }
    }
    return newlyReady;
  }

  getRunnableNodes(): TaskNode[] {
    this.refreshReadyNodes();
    const activeCount = this.nodes.filter((n) => n.status === "Authorized" || n.status === "Running" || n.status === "Verifying").length;
    const availableSlots = Math.max(0, this.workflow.concurrency_limit - activeCount);
    if (availableSlots === 0) return [];

    const ready: TaskNode[] = [];
    for (const node of this.nodes) {
      if (node.status !== "Ready") continue;

      const gate = this.workflow.approval_gates.find((g) => g.before_node === node.id);
      if (gate && !this.approvedGates.has(node.id)) {
        this.requestApproval(node.id, gate.reason);
        continue;
      }

      ready.push(node);
      if (ready.length >= availableSlots) break;
    }
    return ready;
  }

  requestApproval(nodeId: string, reason: string): TaskNode {
    const node = this.getNode(nodeId);
    transitionTaskNode(node, "AwaitingApproval", {
      traceLogger: this.traceLogger,
      runId: this.runId,
      reason,
    });
    if (this.traceLogger) {
      this.traceLogger.emit({
        event_id: `apreq-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        run_id: this.runId,
        task_id: node.id,
        workflow_id: this.workflow.id,
        agent_id: node.assigned_agent,
        event_type: "approval.requested",
        payload: { reason },
      });
    }
    return node;
  }

  approveGate(nodeId: string, actor: string): TaskNode {
    const node = this.getNode(nodeId);
    if (node.status !== "AwaitingApproval") {
      throw new NexusError(
        "NEXUS_ERR_SCHEMA_INVALID",
        `Cannot approve node "${nodeId}" in status "${node.status}"`,
      );
    }
    this.approvedGates.add(nodeId);
    if (this.traceLogger) {
      this.traceLogger.emit({
        event_id: `apres-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        run_id: this.runId,
        task_id: node.id,
        workflow_id: this.workflow.id,
        agent_id: node.assigned_agent,
        event_type: "approval.resolved",
        payload: { decision: "approved", actor },
      });
    }
    return transitionTaskNode(node, "Authorized", {
      traceLogger: this.traceLogger,
      runId: this.runId,
      reason: `Approved by ${actor}`,
    });
  }

  cancelNode(nodeId: string, reason = "Cancelled"): TaskNode {
    const node = this.getNode(nodeId);
    if (node.status === "Completed" || node.status === "Failed" || node.status === "Cancelled") {
      return node;
    }
    if (node.status === "AwaitingApproval" && this.traceLogger) {
      this.traceLogger.emit({
        event_id: `apcan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        run_id: this.runId,
        task_id: node.id,
        workflow_id: this.workflow.id,
        agent_id: node.assigned_agent,
        event_type: "approval.resolved",
        payload: { decision: "cancelled", reason },
      });
    }
    return transitionTaskNode(node, "Cancelled", {
      traceLogger: this.traceLogger,
      runId: this.runId,
      reason,
    });
  }

  isFinished(): boolean {
    return this.nodes.every(
      (n) => n.status === "Completed" || n.status === "Failed" || n.status === "Cancelled",
    );
  }
}
