import fs from "node:fs";
import path from "node:path";
import { NexusError } from "./errors.js";
import { SecretRedactor } from "./redactor.js";
import { isValidTaskStatus, validateTraceEvent } from "./schemas.js";
import type { TaskStatus, TraceEvent } from "./schemas.js";

export interface FoldedTaskState {
  task_id: string;
  status: TaskStatus;
  retry_count: number;
  worktree_path?: string;
  claim?: { owner_id: string; claimed_at: string; expires_at: string };
  last_error?: string;
}

export interface FoldedRunState {
  run_id: string;
  status: "Running" | "Completed" | "Failed";
  tasks: Map<string, FoldedTaskState>;
  event_count: number;
}

export class TraceLogger {
  private readonly baseDir;

  constructor(workspaceDir: string) {
    this.baseDir = path.join(workspaceDir, ".nexus", "runs");
  }

  getEventsPath(runId: string): string {
    return path.join(this.baseDir, runId, "events.jsonl");
  }

  emit(event: TraceEvent): TraceEvent {
    const validated = validateTraceEvent(event, "TraceLogger.emit");
    const sanitized: TraceEvent = {
      ...validated,
      payload: SecretRedactor.redactValue(validated.payload),
    };
    const filePath = this.getEventsPath(sanitized.run_id);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, `${JSON.stringify(sanitized)}\n`, "utf8");
    return sanitized;
  }

  readRun(runId: string): TraceEvent[] {
    const filePath = this.getEventsPath(runId);
    if (!fs.existsSync(filePath)) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `Run trace not found: ${runId}`);
    }
    const lines = fs
      .readFileSync(filePath, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    return lines.map((line, idx) => validateTraceEvent(JSON.parse(line), `${filePath}:${idx + 1}`));
  }

  queryAudit(runId: string): TraceEvent[] {
    return this.readRun(runId).filter((ev) =>
      ["policy.evaluated", "approval.requested", "approval.resolved", "verification.completed"].includes(
        ev.event_type,
      ),
    );
  }

  foldRunState(runId: string): FoldedRunState {
    const events = this.readRun(runId);
    const state: FoldedRunState = {
      run_id: runId,
      status: "Running",
      tasks: new Map<string, FoldedTaskState>(),
      event_count: events.length,
    };

    for (const ev of events) {
      if (ev.event_type === "run.completed") {
        state.status = "Completed";
      } else if (ev.event_type === "run.failed") {
        state.status = "Failed";
      } else if (ev.event_type === "task.transition" && ev.task_id) {
        const nextStatus = String(ev.payload.to ?? "");
        if (!isValidTaskStatus(nextStatus)) continue;
        const prev = state.tasks.get(ev.task_id) ?? {
          task_id: ev.task_id,
          status: "Pending",
          retry_count: 0,
        };
        prev.status = nextStatus;
        if (typeof ev.payload.retry_count === "number") {
          prev.retry_count = ev.payload.retry_count;
        }
        if (nextStatus === "Running" || nextStatus === "Ready" || nextStatus === "Completed") {
          delete prev.claim;
        }
        state.tasks.set(ev.task_id, prev);
      } else if (ev.event_type === "task.claimed" && ev.task_id) {
        const prev = state.tasks.get(ev.task_id) ?? {
          task_id: ev.task_id,
          status: "Ready",
          retry_count: 0,
        };
        prev.claim = {
          owner_id: String(ev.payload.owner_id ?? ""),
          claimed_at: ev.timestamp,
          expires_at: String(ev.payload.expires_at ?? ""),
        };
        state.tasks.set(ev.task_id, prev);
      } else if (ev.event_type === "task.worktree_created" && ev.task_id) {
        const prev = state.tasks.get(ev.task_id) ?? {
          task_id: ev.task_id,
          status: "Authorized",
          retry_count: 0,
        };
        prev.worktree_path = String(ev.payload.worktree_path ?? "");
        state.tasks.set(ev.task_id, prev);
      }
    }

    return state;
  }
}
