import { classifyComplexity, FastPathExecutor } from "./complexity.js";
import { DagScheduler } from "./dag-scheduler.js";
import { NexusError } from "./errors.js";
import type { PolicyGate } from "./policy-gate.js";
import type { TaskNode, WorkflowSpec } from "./schemas.js";
import type { SpecRegistry } from "./spec-registry.js";
import { ClaimLeaseManager, transitionTaskNode } from "./task-fsm.js";
import type { ToolRegistry } from "./tool-registry.js";
import type { TraceLogger } from "./trace-logger.js";
import { Verifier } from "./verifier.js";
import { WorktreeManager } from "./worktree-manager.js";

export interface NodeExecutionContext {
  runId: string;
  worktreeDir: string;
  toolRegistry: ToolRegistry;
  policyGate: PolicyGate;
}

export type TaskExecutorFn = (node: TaskNode, ctx: NodeExecutionContext) => Promise<unknown>;

export interface StartRunRequest {
  runId?: string;
  workflow?: WorkflowSpec;
  prompt?: string;
  agentId?: string;
  profileId?: string;
  targetFiles?: string[];
  actions?: Array<{ toolName: string; input: Record<string, unknown> }>;
}

export interface RunSummary {
  run_id: string;
  status: "Completed" | "Failed" | "AwaitingApproval" | "Cancelled";
  mode: "fast-path" | "dag";
  nodes: Array<{ id: string; status: string; retry_count: number; worktree_path?: string }>;
}

interface ActiveRun {
  runId: string;
  workflow: WorkflowSpec;
  scheduler: DagScheduler;
  profileId: string;
}

export class Orchestrator {
  private readonly workspaceRoot;
  private readonly specRegistry;
  private readonly policyGate;
  private readonly toolRegistry;
  private readonly traceLogger;
  private readonly verifier;
  private readonly worktreeManager;
  private readonly leaseManager;
  private readonly executor;
  private readonly activeRuns;

  constructor(deps: {
    workspaceRoot: string;
    specRegistry?: SpecRegistry;
    policyGate: PolicyGate;
    toolRegistry: ToolRegistry;
    traceLogger: TraceLogger;
    verifier?: Verifier;
    worktreeManager?: WorktreeManager;
    executor: TaskExecutorFn;
  }) {
    this.workspaceRoot = deps.workspaceRoot;
    this.specRegistry = deps.specRegistry;
    this.policyGate = deps.policyGate;
    this.toolRegistry = deps.toolRegistry;
    this.traceLogger = deps.traceLogger;
    this.verifier = deps.verifier ?? new Verifier(deps.workspaceRoot, deps.policyGate, deps.traceLogger);
    this.worktreeManager = deps.worktreeManager ?? new WorktreeManager(deps.workspaceRoot, deps.traceLogger);
    this.leaseManager = new ClaimLeaseManager(deps.traceLogger);
    this.executor = deps.executor;
    this.activeRuns = new Map<string, ActiveRun>();
  }

  async startRun(req: StartRunRequest): Promise<RunSummary> {
    const runId = req.runId ?? `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    if (!req.workflow && req.prompt && req.actions) {
      const classification = classifyComplexity({
        prompt: req.prompt,
        targetFiles: req.targetFiles,
      });
      if (classification.tier === "trivial") {
        const fastPath = new FastPathExecutor(this.toolRegistry, this.traceLogger);
        await fastPath.execute({
          runId,
          agentId: req.agentId ?? "coder",
          profileId: req.profileId ?? "scoped-implementer",
          prompt: req.prompt,
          targetFiles: req.targetFiles,
          actions: req.actions,
        });
        return {
          run_id: runId,
          status: "Completed",
          mode: "fast-path",
          nodes: [{ id: "fast-path-node-1", status: "Completed", retry_count: 0 }],
        };
      }
    }

    if (!req.workflow) {
      throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", "WorkflowSpec is required for non-trivial Orchestrator runs");
    }

    const scheduler = new DagScheduler(req.workflow, runId, this.traceLogger);
    const profileId = req.profileId ?? "scoped-implementer";
    this.activeRuns.set(runId, { runId, workflow: req.workflow, scheduler, profileId });

    this.emitRunEvent(runId, "run.started", {
      workflow_id: req.workflow.id,
      node_count: req.workflow.nodes.length,
    });

    return this.driveRun(runId);
  }

  async approveGate(runId: string, nodeId: string, actor: string): Promise<RunSummary> {
    const active = this.activeRuns.get(runId);
    if (!active) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `Active run not found: ${runId}`);
    }
    active.scheduler.approveGate(nodeId, actor);
    return this.driveRun(runId);
  }

  async cancelRun(runId: string, reason = "Cancelled by operator"): Promise<RunSummary> {
    const active = this.activeRuns.get(runId);
    if (!active) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `Active run not found: ${runId}`);
    }
    for (const node of active.scheduler.getNodes()) {
      active.scheduler.cancelNode(node.id, reason);
    }
    this.emitRunEvent(runId, "run.failed", { reason, cancelled: true });
    return this.buildSummary(active, "Cancelled");
  }

  async resumeRun(runId: string, workflow: WorkflowSpec, profileId = "scoped-implementer"): Promise<RunSummary> {
    const folded = this.traceLogger.foldRunState(runId);
    const scheduler = new DagScheduler(workflow, runId, this.traceLogger);

    for (const node of scheduler.getNodes()) {
      const saved = folded.tasks.get(node.id);
      if (!saved) continue;

      node.retry_count = saved.retry_count;
      node.worktree_path = saved.worktree_path;

      if (saved.status === "Completed" || saved.status === "Failed" || saved.status === "Cancelled") {
        node.status = saved.status;
      } else if (saved.status === "AwaitingApproval") {
        node.status = "AwaitingApproval";
      } else if (saved.status === "Running" || saved.status === "Verifying" || saved.status === "Authorized") {
        // Release stale claim and re-queue as Ready
        delete node.claim;
        node.status = "Ready";
      } else {
        node.status = saved.status;
      }
    }

    const active: ActiveRun = { runId, workflow, scheduler, profileId };
    this.activeRuns.set(runId, active);

    this.emitRunEvent(runId, "run.resumed", {
      workflow_id: workflow.id,
      resumed_from_events: folded.event_count,
    });

    return this.driveRun(runId);
  }

  private async driveRun(runId: string): Promise<RunSummary> {
    const active = this.activeRuns.get(runId);
    if (!active) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `Active run not found: ${runId}`);
    }

    while (!active.scheduler.isFinished()) {
      const authorizedAwaitingExec = active.scheduler
        .getNodes()
        .filter((n) => n.status === "Authorized");
      const runnable = active.scheduler.getRunnableNodes();
      const batch = [...authorizedAwaitingExec, ...runnable].slice(0, active.workflow.concurrency_limit);

      if (batch.length === 0) {
        const hasAwaiting = active.scheduler.getNodes().some((n) => n.status === "AwaitingApproval");
        if (hasAwaiting) {
          return this.buildSummary(active, "AwaitingApproval");
        }
        break;
      }

      await Promise.all(batch.map((node) => this.executeSingleNode(active, node)));
    }

    const hasFailed = active.scheduler.getNodes().some((n) => n.status === "Failed");
    if (hasFailed) {
      this.emitRunEvent(runId, "run.failed", { reason: "One or more TaskNodes failed" });
      return this.buildSummary(active, "Failed");
    }

    const hasAwaiting = active.scheduler.getNodes().some((n) => n.status === "AwaitingApproval");
    if (hasAwaiting) {
      return this.buildSummary(active, "AwaitingApproval");
    }

    this.emitRunEvent(runId, "run.completed", {
      completed_nodes: active.scheduler.getNodes().filter((n) => n.status === "Completed").length,
    });
    return this.buildSummary(active, "Completed");
  }

  private async executeSingleNode(active: ActiveRun, node: TaskNode): Promise<void> {
    const profileId = this.resolveProfileForNode(node, active.profileId);

    if (node.status === "Ready") {
      transitionTaskNode(node, "Authorized", {
        traceLogger: this.traceLogger,
        runId: active.runId,
      });
    }

    this.leaseManager.acquire(node, `orchestrator-${active.runId}`, node.timeout_s * 1000, active.runId);

    let worktreeDir = this.workspaceRoot;
    if (node.isolation === "worktree") {
      if (!node.worktree_path) {
        const wt = await this.worktreeManager.createWorktree(active.runId, node.id, node.assigned_agent);
        node.worktree_path = wt.worktree_path;
      }
      worktreeDir = node.worktree_path;
    }

    transitionTaskNode(node, "Running", {
      traceLogger: this.traceLogger,
      runId: active.runId,
    });

    try {
      await this.executor(node, {
        runId: active.runId,
        worktreeDir,
        toolRegistry: this.toolRegistry,
        policyGate: this.policyGate,
      });
    } catch (err) {
      if (err instanceof NexusError && err.code === "NEXUS_ERR_POLICY_DENIED") {
        const evalObj = (err.details as Record<string, unknown> | undefined)?.evaluation as Record<string, unknown> | undefined;
        const evalDecision = evalObj?.decision;
        if (evalDecision === "ask") {
          active.scheduler.requestApproval(node.id, err.message);
          return;
        }
        transitionTaskNode(node, "Failed", {
          traceLogger: this.traceLogger,
          runId: active.runId,
          reason: err.message,
        });
        return;
      }

      if (err instanceof NexusError && err.code === "NEXUS_ERR_TOOL_TIMEOUT") {
        transitionTaskNode(node, "TimedOut", {
          traceLogger: this.traceLogger,
          runId: active.runId,
          reason: err.message,
        });
        if (node.retry_count < node.max_retries) {
          node.retry_count += 1;
          transitionTaskNode(node, "Ready", {
            traceLogger: this.traceLogger,
            runId: active.runId,
            reason: "Retrying after timeout",
          });
        } else {
          transitionTaskNode(node, "Failed", {
            traceLogger: this.traceLogger,
            runId: active.runId,
            reason: "Retries exhausted after timeout",
          });
        }
        return;
      }

      transitionTaskNode(node, "Failed", {
        traceLogger: this.traceLogger,
        runId: active.runId,
        reason: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    transitionTaskNode(node, "Verifying", {
      traceLogger: this.traceLogger,
      runId: active.runId,
    });

    const report = await this.verifier.verify(node, worktreeDir, active.runId, profileId);
    if (!report.passed) {
      if (node.retry_count < node.max_retries) {
        node.retry_count += 1;
        node.input = { ...node.input, _last_verification_error: report.summary };
        transitionTaskNode(node, "Ready", {
          traceLogger: this.traceLogger,
          runId: active.runId,
          reason: report.summary,
        });
      } else {
        transitionTaskNode(node, "Failed", {
          traceLogger: this.traceLogger,
          runId: active.runId,
          reason: report.summary,
        });
      }
      return;
    }

    if (node.isolation === "worktree") {
      try {
        await this.worktreeManager.mergeWorktreeSequential(active.runId, node.id);
      } catch (err) {
        if (err instanceof NexusError && err.code === "NEXUS_ERR_WORKTREE_CONFLICT") {
          active.scheduler.requestApproval(node.id, err.message);
          return;
        }
        throw err;
      }
    }

    transitionTaskNode(node, "Completed", {
      traceLogger: this.traceLogger,
      runId: active.runId,
    });
  }

  private resolveProfileForNode(node: TaskNode, fallbackProfileId: string): string {
    if (!this.specRegistry) return fallbackProfileId;
    const agent = this.specRegistry.getAgent(node.assigned_agent);
    return agent?.permission_profile ?? fallbackProfileId;
  }

  private buildSummary(
    active: ActiveRun,
    status: RunSummary["status"],
  ): RunSummary {
    return {
      run_id: active.runId,
      status,
      mode: "dag",
      nodes: active.scheduler.getNodes().map((n) => ({
        id: n.id,
        status: n.status,
        retry_count: n.retry_count,
        worktree_path: n.worktree_path,
      })),
    };
  }

  private emitRunEvent(
    runId: string,
    eventType: "run.started" | "run.completed" | "run.failed" | "run.resumed",
    payload: Record<string, unknown>,
  ): void {
    this.traceLogger.emit({
      event_id: `orch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      run_id: runId,
      event_type: eventType,
      payload,
    });
  }
}
