import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SecretRedactor, TraceLogger } from "../dist/index.js";

describe("SecretRedactor & TraceLogger (T-005 / T-006 / TC-12 / TC-13)", () => {
  it("TC-13: redacts API keys, bearer tokens, and secret fields before writing events.jsonl", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-tc13-"));
    const logger = new TraceLogger(tmp);

    const secretKey = "sk-ant-api03-testsecret1234567890abcdef";
    const ghToken = "ghp_1234567890abcdefghijklmnopqrstuvwxyz";
    logger.emit({
      event_id: "ev-1",
      timestamp: "2026-12-12T13:00:00.000Z",
      run_id: "run-sec",
      event_type: "tool.invoked",
      payload: {
        cmd: `curl -H "Authorization: Bearer ${ghToken}"`,
        nested: { api_key: secretKey, note: `leaked ${secretKey}` },
      },
    });

    const rawDisk = fs.readFileSync(logger.getEventsPath("run-sec"), "utf8");
    assert.ok(!rawDisk.includes(secretKey), "Raw Anthropic-style key must not appear on disk");
    assert.ok(!rawDisk.includes(ghToken), "Raw GitHub token must not appear on disk");
    assert.ok(rawDisk.includes("[REDACTED]"));
    assert.equal(SecretRedactor.redactString("token=my_super_secret_value_99"), "token=[REDACTED]");

    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("TC-12 (fold logic): reconstructs Completed vs interrupted Running tasks from events.jsonl", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-tc12-"));
    const logger = new TraceLogger(tmp);

    logger.emit({
      event_id: "e1",
      timestamp: "2026-12-12T13:00:00Z",
      run_id: "run-crash",
      event_type: "run.started",
      payload: { workflow_id: "sdd" },
    });
    logger.emit({
      event_id: "e2",
      timestamp: "2026-12-12T13:00:01Z",
      run_id: "run-crash",
      task_id: "node-1",
      event_type: "task.transition",
      payload: { from: "Ready", to: "Completed" },
    });
    logger.emit({
      event_id: "e3",
      timestamp: "2026-12-12T13:00:02Z",
      run_id: "run-crash",
      task_id: "node-2",
      event_type: "task.claimed",
      payload: { owner_id: "worker-1", expires_at: "2026-12-12T13:05:00Z" },
    });
    logger.emit({
      event_id: "e4",
      timestamp: "2026-12-12T13:00:03Z",
      run_id: "run-crash",
      task_id: "node-2",
      event_type: "task.worktree_created",
      payload: { worktree_path: ".nexus/worktrees/node-2" },
    });

    const folded = logger.foldRunState("run-crash");
    assert.equal(folded.status, "Running");
    assert.equal(folded.tasks.get("node-1")?.status, "Completed");
    assert.equal(folded.tasks.get("node-2")?.worktree_path, ".nexus/worktrees/node-2");
    assert.equal(folded.tasks.get("node-2")?.claim?.owner_id, "worker-1");

    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
