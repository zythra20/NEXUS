import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PolicyGate } from "./policy-gate.js";
import { SecretRedactor } from "./redactor.js";
import type { AgentSpec, TaskNode } from "./schemas.js";
import type { TraceLogger } from "./trace-logger.js";

export type ContextTier = "required" | "recommended" | "optional";

export interface ContextCandidate {
  id: string;
  path?: string;
  tier: ContextTier;
  source_type: "system" | "untrusted";
  content?: string;
}

export interface ContextItem {
  id: string;
  path?: string;
  tier: ContextTier;
  source_type: "system" | "untrusted";
  content: string;
  tokens: number;
  sha256: string;
}

export interface ContextBundle {
  task_id: string;
  agent_id: string;
  max_tokens: number;
  used_tokens: number;
  excluded_count: number;
  deduplicated_count: number;
  items: ContextItem[];
}

const TIER_PRIORITY: Record<ContextTier, number> = {
  required: 0,
  recommended: 1,
  optional: 2,
};

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export class ContextAssembler {
  private readonly workspaceRoot;
  private readonly policyGate;
  private readonly traceLogger;

  constructor(workspaceRoot: string, policyGate: PolicyGate, traceLogger?: TraceLogger) {
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.policyGate = policyGate;
    this.traceLogger = traceLogger;
  }

  async assemble(params: {
    task: Pick<TaskNode, "id" | "assigned_agent">;
    agentSpec: Pick<AgentSpec, "id" | "permission_profile" | "context">;
    candidates: ContextCandidate[];
    budget?: number;
    runId?: string;
  }): Promise<ContextBundle> {
    const maxTokens = params.budget ?? params.agentSpec.context.max_tokens;
    const sorted = [...params.candidates].sort((a, b) => TIER_PRIORITY[a.tier] - TIER_PRIORITY[b.tier]);

    const seenHashes = new Set<string>();
    const items: ContextItem[] = [];
    let usedTokens = 0;
    let excludedCount = 0;
    let deduplicatedCount = 0;

    for (const cand of sorted) {
      let rawContent = cand.content;

      if (cand.path) {
        const evaluation = this.policyGate.evaluate({
          profileId: params.agentSpec.permission_profile,
          action: "fs.read",
          target: cand.path,
          runId: params.runId,
          taskId: params.task.id,
          agentId: params.agentSpec.id,
        });
        if (evaluation.decision !== "allow") {
          excludedCount += 1;
          continue;
        }

        if (rawContent === undefined) {
          const { absPath } = this.policyGate.resolveWorkspacePath(cand.path);
          if (!fs.existsSync(absPath) || fs.statSync(absPath).isDirectory()) {
            excludedCount += 1;
            continue;
          }
          rawContent = fs.readFileSync(absPath, "utf8");
        }
      }

      if (rawContent === undefined) {
        excludedCount += 1;
        continue;
      }

      const sanitized = SecretRedactor.redactString(rawContent);
      const sha256 = crypto.createHash("sha256").update(sanitized).digest("hex");
      if (seenHashes.has(sha256)) {
        deduplicatedCount += 1;
        continue;
      }

      const tokens = estimateTokens(sanitized);
      if (usedTokens + tokens > maxTokens) {
        // Trim only if nothing has been added yet or skip to fit budget
        const remaining = maxTokens - usedTokens;
        if (remaining > 64 && cand.tier === "required") {
          const truncated = sanitized.slice(0, remaining * 4);
          const truncTokens = estimateTokens(truncated);
          seenHashes.add(sha256);
          items.push({
            id: cand.id,
            path: cand.path,
            tier: cand.tier,
            source_type: cand.source_type,
            content: truncated,
            tokens: truncTokens,
            sha256,
          });
          usedTokens += truncTokens;
        } else {
          excludedCount += 1;
        }
        continue;
      }

      seenHashes.add(sha256);
      items.push({
        id: cand.id,
        path: cand.path,
        tier: cand.tier,
        source_type: cand.source_type,
        content: sanitized,
        tokens,
        sha256,
      });
      usedTokens += tokens;
    }

    const bundle: ContextBundle = {
      task_id: params.task.id,
      agent_id: params.agentSpec.id,
      max_tokens: maxTokens,
      used_tokens: usedTokens,
      excluded_count: excludedCount,
      deduplicated_count: deduplicatedCount,
      items,
    };

    if (this.traceLogger && params.runId) {
      this.traceLogger.emit({
        event_id: `ctx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        run_id: params.runId,
        task_id: params.task.id,
        agent_id: params.agentSpec.id,
        event_type: "context.assembled",
        payload: {
          max_tokens: maxTokens,
          used_tokens: usedTokens,
          item_count: items.length,
          excluded_count: excludedCount,
          deduplicated_count: deduplicatedCount,
        },
      });
    }

    return bundle;
  }
}
