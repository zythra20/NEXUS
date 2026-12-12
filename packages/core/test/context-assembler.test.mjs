import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ContextAssembler, PolicyGate, TraceLogger } from "../dist/index.js";

describe("ContextAssembler (T-013 / TC-07)", () => {
  it("TC-07: enforces <=8000 token budget, deduplicates, excludes .env, and preserves untrusted tags", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-ctx-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, ".env"), "SECRET_KEY=supersecret123456\n", "utf8");
      fs.writeFileSync(path.join(tmpDir, "src", "a.ts"), "export const a = 1;\n".repeat(400), "utf8");
      fs.writeFileSync(path.join(tmpDir, "src", "b.ts"), "export const b = 2;\n".repeat(15000), "utf8"); // ~75k tokens

      const traceLogger = new TraceLogger(tmpDir);
      const policyGate = new PolicyGate(tmpDir, [], traceLogger);
      const assembler = new ContextAssembler(tmpDir, policyGate, traceLogger);

      const candidates = [
        { id: "env-file", path: ".env", tier: "required", source_type: "untrusted" },
        { id: "file-a-1", path: "src/a.ts", tier: "required", source_type: "untrusted" },
        { id: "file-a-dup", path: "src/a.ts", tier: "recommended", source_type: "untrusted" },
        { id: "file-b", path: "src/b.ts", tier: "optional", source_type: "untrusted" },
        {
          id: "inline-huge",
          tier: "optional",
          source_type: "untrusted",
          content: "x".repeat(120000), // 30k tokens
        },
      ];

      const bundle = await assembler.assemble({
        task: { id: "task-ctx-1", assigned_agent: "coder" },
        agentSpec: {
          id: "coder",
          permission_profile: "scoped-implementer",
          context: { required: ["src/a.ts"], max_tokens: 8000 },
        },
        candidates,
        budget: 8000,
        runId: "run-tc07",
      });

      assert.ok(bundle.used_tokens <= 8000, `Expected <= 8000 tokens, got ${bundle.used_tokens}`);
      assert.equal(bundle.items.some((i) => i.path === ".env"), false);
      assert.equal(bundle.deduplicated_count, 1);
      assert.ok(bundle.items.every((i) => i.source_type === "untrusted"));

      const events = traceLogger.readRun("run-tc07");
      assert.ok(events.some((e) => e.event_type === "context.assembled"));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
