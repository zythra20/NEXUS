import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { NexusError } from "./errors.js";
import type { TraceLogger } from "./trace-logger.js";

const execFileAsync = promisify(execFile);

export interface MergeResult {
  merged: boolean;
  branch: string;
}

export interface WorktreeInfo {
  worktree_path: string;
  branch: string;
}

function sanitizeSegment(segment: string, label: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(segment) || segment.includes("..")) {
    throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", `Invalid ${label} for worktree: "${segment}"`);
  }
  return segment;
}

export class WorktreeManager {
  private readonly repoRoot;
  private readonly traceLogger;
  private mergeQueue;

  constructor(repoRoot: string, traceLogger?: TraceLogger) {
    this.repoRoot = path.resolve(repoRoot);
    this.traceLogger = traceLogger;
    this.mergeQueue = Promise.resolve();
  }

  getWorktreePath(runId: string, taskId: string): string {
    const safeRun = sanitizeSegment(runId, "runId");
    const safeTask = sanitizeSegment(taskId, "taskId");
    return path.join(this.repoRoot, ".nexus", "worktrees", safeRun, safeTask);
  }

  getBranchName(runId: string, taskId: string): string {
    const safeRun = sanitizeSegment(runId, "runId");
    const safeTask = sanitizeSegment(taskId, "taskId");
    return `nexus/${safeRun}/${safeTask}`;
  }

  async createWorktree(runId: string, taskId: string, agentId?: string): Promise<WorktreeInfo> {
    const worktreePath = this.getWorktreePath(runId, taskId);
    const branch = this.getBranchName(runId, taskId);
    fs.mkdirSync(path.dirname(worktreePath), { recursive: true });

    try {
      await execFileAsync("git", ["worktree", "add", "-b", branch, worktreePath, "HEAD"], {
        cwd: this.repoRoot,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new NexusError("NEXUS_ERR_PERSISTENCE", `Failed to create worktree at ${worktreePath}: ${msg}`);
    }

    if (this.traceLogger) {
      this.traceLogger.emit({
        event_id: `wt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        run_id: runId,
        task_id: taskId,
        agent_id: agentId,
        event_type: "task.worktree_created",
        payload: {
          worktree_path: worktreePath,
          branch,
        },
      });
    }

    return { worktree_path: worktreePath, branch };
  }

  async isWorktreeClean(worktreePath: string): Promise<boolean> {
    const { stdout } = await execFileAsync("git", ["status", "--porcelain"], {
      cwd: worktreePath,
    });
    return stdout.trim().length === 0;
  }

  async mergeWorktreeSequential(runId: string, taskId: string): Promise<MergeResult> {
    const runMerge = async (): Promise<MergeResult> => {
      const branch = this.getBranchName(runId, taskId);
      try {
        await execFileAsync(
          "git",
          ["merge", "--no-ff", branch, "-m", `nexus: merge ${branch}`],
          { cwd: this.repoRoot },
        );
        return { merged: true, branch };
      } catch (err) {
        try {
          await execFileAsync("git", ["merge", "--abort"], { cwd: this.repoRoot });
        } catch {
          // ignore if no merge in progress
        }
        const msg = err instanceof Error ? err.message : String(err);
        throw new NexusError(
          "NEXUS_ERR_WORKTREE_CONFLICT",
          `Worktree merge conflict for branch "${branch}": ${msg}`,
          { details: { run_id: runId, task_id: taskId, branch } },
        );
      }
    };

    const next = this.mergeQueue.then(runMerge, runMerge);
    this.mergeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async cleanupWorktree(runId: string, taskId: string, deleteBranch = false): Promise<void> {
    const worktreePath = this.getWorktreePath(runId, taskId);
    const branch = this.getBranchName(runId, taskId);
    if (fs.existsSync(worktreePath)) {
      await execFileAsync("git", ["worktree", "remove", "--force", worktreePath], {
        cwd: this.repoRoot,
      });
    }
    if (deleteBranch) {
      try {
        await execFileAsync("git", ["branch", "-D", branch], { cwd: this.repoRoot });
      } catch {
        // branch may already be removed
      }
    }
  }
}
