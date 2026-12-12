import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  classifyComplexity,
  FastPathExecutor,
  PolicyGate,
  ToolRegistry,
  TraceLogger,
  registerCoreTools,
} from "../dist/index.js";

describe("Complexity Classifier & FastPathExecutor (T-009 / TC-02)", () => {
  it("TC-02: classifies trivial typo fix and executes Fast Path (1 node, 0 worktrees, 0 subagents)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-fastpath-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, "src", "hello.ts"), "export const msg = 'helo';\n", "utf8");

      const classification = classifyComplexity({
        prompt: "Fix typo in src/hello.ts",
        targetFiles: ["src/hello.ts"],
        risk: "low",
      });
      assert.equal(classification.tier, "trivial");

      const traceLogger = new TraceLogger(tmpDir);
      const policyGate = new PolicyGate(tmpDir, [], traceLogger);
      const registry = new ToolRegistry(tmpDir, policyGate, traceLogger);
      registerCoreTools(registry);

      const executor = new FastPathExecutor(registry, traceLogger);
      const result = await executor.execute({
        runId: "run-fast-01",
        agentId: "coder",
        profileId: "scoped-implementer",
        prompt: "Fix typo in src/hello.ts",
        targetFiles: ["src/hello.ts"],
        actions: [
          {
            toolName: "fs.write_scoped",
            input: {
              path: "src/hello.ts",
              content: "export const msg = 'hello';\n",
            },
          },
        ],
      });

      assert.equal(result.tier, "trivial");
      assert.equal(result.nodes_executed, 1);
      assert.equal(result.worktrees_created, 0);
      assert.equal(result.subagents_spawned, 0);
      assert.equal(
        fs.readFileSync(path.join(tmpDir, "src", "hello.ts"), "utf8"),
        "export const msg = 'hello';\n",
      );

      const events = traceLogger.readRun("run-fast-01");
      assert.ok(events.some((e) => e.event_type === "run.started"));
      assert.ok(events.some((e) => e.event_type === "run.completed"));
      assert.equal(events.some((e) => e.event_type === "task.worktree_created"), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("classifies standard and complex requests accurately", () => {
    const standard = classifyComplexity({
      prompt: "Add unit tests for parser",
      targetFiles: ["src/a.ts", "test/a.test.ts"],
      risk: "medium",
    });
    assert.equal(standard.tier, "standard");

    const complex = classifyComplexity({
      prompt: "Refactor authentication and database migration across modules",
      targetFiles: ["src/a.ts", "src/b.ts"],
      risk: "high",
    });
    assert.equal(complex.tier, "complex");
  });
});
