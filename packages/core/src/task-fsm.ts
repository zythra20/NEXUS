import { NexusError } from "./errors.js";
import type { TaskNode, TaskStatus } from "./schemas.js";
import type { TraceLogger } from "./trace-logger.js";

export const ALLOWED_TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  Pending: ["Blocked", "Ready", "Cancelled"],
  Blocked: ["Ready", "Cancelled"],
  Ready: ["Authorized", "AwaitingApproval", "Cancelled"],
  Authorized: ["Running", "AwaitingApproval", "Cancelled"],
  Running: ["Verifying", "AwaitingApproval", "TimedOut", "Failed", "Cancelled"],
  AwaitingApproval: ["Authorized", "Ready", "Cancelled"],
  Verifying: ["Completed", "Ready", "Failed", "Cancelled"],
  TimedOut: ["Ready", "Failed", "Cancelled"],
  Completed: [],
  Failed: [],
  Cancelled: [],
};

export function canTransitionTask(from: TaskStatus, to: TaskStatus): boolean {
  return ALLOWED_TASK_TRANSITIONS[from]?.includes(to) ?? false;
}

export function transitionTaskNode(
  node: TaskNode,
  to: TaskStatus,
  options?: {
    traceLogger?: TraceLogger;
    runId?: string;
    reason?: string;
  },
): TaskNode {
  const from = node.status;
  if (!canTransitionTask(from, to)) {
    throw new NexusError(
      "NEXUS_ERR_SCHEMA_INVALID",
      `Illegal TaskNode FSM transition for "${node.id}": ${from} -> ${to}`,
      { details: { task_id: node.id, from, to } },
    );
  }

  node.status = to;
  if (to === "Running" || to === "Ready" || to === "Completed" || to === "Cancelled") {
    delete node.claim;
  }

  if (options?.traceLogger && options.runId) {
    options.traceLogger.emit({
      event_id: `fsm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      run_id: options.runId,
      task_id: node.id,
      agent_id: node.assigned_agent,
      event_type: "task.transition",
      payload: {
        from,
        to,
        retry_count: node.retry_count,
        reason: options.reason ?? "",
      },
    });
  }

  return node;
}

export class ClaimLeaseManager {
  private readonly traceLogger;

  constructor(traceLogger?: TraceLogger) {
    this.traceLogger = traceLogger;
  }

  acquire(
    node: TaskNode,
    ownerId: string,
    ttlMs = 30000,
    runId?: string,
    nowMs = Date.now(),
  ): { owner_id: string; claimed_at: string; expires_at: string } {
    if (node.claim && !this.isExpired(node, nowMs) && node.claim.owner_id !== ownerId) {
      throw new NexusError(
        "NEXUS_ERR_PERSISTENCE",
        `Task "${node.id}" is already claimed by "${node.claim.owner_id}" until ${node.claim.expires_at}`,
      );
    }

    const claimedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + ttlMs).toISOString();
    node.claim = {
      owner_id: ownerId,
      claimed_at: claimedAt,
      expires_at: expiresAt,
    };

    if (this.traceLogger && runId) {
      this.traceLogger.emit({
        event_id: `claim-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: claimedAt,
        run_id: runId,
        task_id: node.id,
        agent_id: node.assigned_agent,
        event_type: "task.claimed",
        payload: {
          owner_id: ownerId,
          expires_at: expiresAt,
        },
      });
    }

    return node.claim;
  }

  renew(node: TaskNode, ownerId: string, ttlMs = 30000, nowMs = Date.now()): void {
    if (!node.claim || node.claim.owner_id !== ownerId) {
      throw new NexusError("NEXUS_ERR_PERSISTENCE", `Cannot renew claim for "${node.id}": not owner`);
    }
    node.claim.expires_at = new Date(nowMs + ttlMs).toISOString();
  }

  release(node: TaskNode): void {
    delete node.claim;
  }

  isExpired(node: TaskNode, nowMs = Date.now()): boolean {
    if (!node.claim) return false;
    return Date.parse(node.claim.expires_at) <= nowMs;
  }

  reclaimExpired(nodes: TaskNode[], nowMs = Date.now()): string[] {
    const reclaimed: string[] = [];
    for (const node of nodes) {
      if (node.claim && this.isExpired(node, nowMs)) {
        delete node.claim;
        reclaimed.push(node.id);
      }
    }
    return reclaimed;
  }
}
