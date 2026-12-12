import { NexusError } from "./errors.js";
import type { ComplexityTier, RiskLevel } from "./schemas.js";
import type { ToolRegistry } from "./tool-registry.js";
import type { TraceLogger } from "./trace-logger.js";

export interface ComplexityRequest {
  prompt: string;
  targetFiles?: string[];
  risk?: RiskLevel;
  requiresWorktree?: boolean;
  explicitTier?: ComplexityTier;
}

export interface ComplexityClassification {
  tier: ComplexityTier;
  reason: string;
}

export interface FastPathAction {
  toolName: string;
  input: Record<string, unknown>;
}

export interface FastPathRequest {
  runId: string;
  agentId: string;
  profileId: string;
  prompt: string;
  targetFiles?: string[];
  actions: FastPathAction[];
}

export interface FastPathResult {
  run_id: string;
  tier: "trivial";
  nodes_executed: 1;
  worktrees_created: 0;
  subagents_spawned: 0;
  outputs: unknown[];
}

const COMPLEX_KEYWORDS = /\b(architect|migration|refactor|security|auth|database|multi-file|worktree|parallel|orchestrat|breaking change)\b/i;
const TRIVIAL_KEYWORDS = /\b(typo|spelling|comment|rename|whitespace|format|docstring|readme)\b/i;

export function classifyComplexity(req: ComplexityRequest): ComplexityClassification {
  if (req.explicitTier) {
    return { tier: req.explicitTier, reason: "Explicit tier override" };
  }

  const fileCount = req.targetFiles?.length ?? 0;

  if (req.risk === "high" || req.requiresWorktree || fileCount > 5 || COMPLEX_KEYWORDS.test(req.prompt)) {
    return {
      tier: "complex",
      reason: `High risk, >5 files (${fileCount}), worktree requested, or complex domain keywords detected`,
    };
  }

  if (fileCount <= 1 && (req.risk ?? "low") === "low" && TRIVIAL_KEYWORDS.test(req.prompt)) {
    return {
      tier: "trivial",
      reason: "Single-file low-risk edit matching trivial pattern",
    };
  }

  if (fileCount <= 1 && (req.risk ?? "low") === "low" && req.prompt.length < 120) {
    return {
      tier: "trivial",
      reason: "Short single-file low-risk request",
    };
  }

  return {
    tier: "standard",
    reason: `Standard multi-step or multi-file (${fileCount}) request`,
  };
}

export class FastPathExecutor {
  private readonly toolRegistry;
  private readonly traceLogger;

  constructor(toolRegistry: ToolRegistry, traceLogger?: TraceLogger) {
    this.toolRegistry = toolRegistry;
    this.traceLogger = traceLogger;
  }

  async execute(req: FastPathRequest): Promise<FastPathResult> {
    const classification = classifyComplexity({
      prompt: req.prompt,
      targetFiles: req.targetFiles,
    });
    if (classification.tier !== "trivial") {
      throw new NexusError(
        "NEXUS_ERR_SCHEMA_INVALID",
        `FastPathExecutor only accepts trivial requests (classified as "${classification.tier}")`,
      );
    }

    const taskId = "fast-path-node-1";
    this.emit(req.runId, taskId, req.agentId, "run.started", {
      mode: "fast-path",
      tier: "trivial",
    });
    this.emit(req.runId, taskId, req.agentId, "task.transition", {
      from: "Pending",
      to: "Running",
      retry_count: 0,
    });

    const outputs: unknown[] = [];
    try {
      for (const action of req.actions) {
        const out = await this.toolRegistry.invoke({
          toolName: action.toolName,
          input: action.input,
          profileId: req.profileId,
          runId: req.runId,
          taskId,
          agentId: req.agentId,
        });
        outputs.push(out);
      }

      this.emit(req.runId, taskId, req.agentId, "task.transition", {
        from: "Running",
        to: "Completed",
        retry_count: 0,
      });
      this.emit(req.runId, taskId, req.agentId, "run.completed", {
        nodes_executed: 1,
        worktrees_created: 0,
        subagents_spawned: 0,
      });

      return {
        run_id: req.runId,
        tier: "trivial",
        nodes_executed: 1,
        worktrees_created: 0,
        subagents_spawned: 0,
        outputs,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.emit(req.runId, taskId, req.agentId, "task.transition", {
        from: "Running",
        to: "Failed",
        retry_count: 0,
        error: message,
      });
      this.emit(req.runId, taskId, req.agentId, "run.failed", { error: message });
      throw err;
    }
  }

  private emit(
    runId: string,
    taskId: string,
    agentId: string,
    eventType: "run.started" | "run.completed" | "run.failed" | "task.transition",
    payload: Record<string, unknown>,
  ): void {
    if (!this.traceLogger) return;
    this.traceLogger.emit({
      event_id: `fp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      run_id: runId,
      task_id: taskId,
      agent_id: agentId,
      event_type: eventType,
      payload,
    });
  }
}
