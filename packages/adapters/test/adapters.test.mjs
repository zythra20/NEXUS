import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NexusError } from "@nexus/core";
import {
  AdapterRegistry,
  ClaudeCodeAdapter,
  ClineAdapter,
  CodexAdapter,
  CopilotVSCodeAdapter,
  CursorAdapter,
  OpenCodeAdapter,
  RooCodeAdapter,
  StandaloneAdapter,
  WindsurfAdapter,
} from "../dist/index.js";

function makeSampleBundle(overrides = {}) {
  return {
    agents: [
      {
        schema_version: "nexus/agent/v1",
        id: "coder",
        name: "Coder",
        version: "1.0.0",
        description: "Implements scoped code changes",
        category: "engineering",
        responsibilities: ["Write TypeScript", "Run tests"],
        non_responsibilities: ["Modify policies"],
        input_contract: { required: ["task"] },
        output_contract: { format: "markdown" },
        context: { required: ["src/**"], max_tokens: 8000 },
        capabilities: { tools: ["fs.read_range", "fs.write_scoped"], skills: ["tdd"] },
        model_hints: { tier: "balanced" },
        permission_profile: "scoped-implementer",
        memory_scope: { read: ["session"], write: ["session"] },
        delegation: { can_delegate: false, allowed_targets: [] },
        execution: { timeout_seconds: 120, max_retries: 1, retry_backoff: "fixed" },
        verification: { required_checks: ["npm test"] },
      },
    ],
    workflows: [
      {
        schema_version: "nexus/workflow/v1",
        id: "feature-flow",
        version: "1.0.0",
        trigger: "manual",
        complexity_threshold: "standard",
        concurrency_limit: 1,
        approval_gates: [],
        nodes: [
          {
            id: "impl",
            title: "Implement feature",
            complexity: "standard",
            risk: "low",
            depends_on: [],
            assigned_agent: "coder",
            input: {},
            acceptance_criteria: ["Passes tests"],
            verifiers: [],
            isolation: "none",
            timeout_s: 60,
            max_retries: 0,
          },
        ],
      },
    ],
    policies: [],
    skills: [
      {
        id: "tdd",
        name: "TDD",
        description: "Test-driven development",
        body: "# TDD\nWrite failing tests first.",
        file_path: "skills/tdd/SKILL.md",
      },
    ],
    mcp_servers: [{ id: "git-mcp", command: "npx", args: ["-y", "@modelcontextprotocol/server-git"] }],
    requires_hooks: true,
    ...overrides,
  };
}

describe("@nexus/adapters (T-016..T-019 & T-021..T-025 / TC-10)", () => {
  it("TC-10 (Standalone & OpenCode): exports valid native configs and validates targets", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-adp-"));
    try {
      const registry = new AdapterRegistry();
      registry.register(new StandaloneAdapter());
      registry.register(new OpenCodeAdapter());

      const bundle = makeSampleBundle();

      const standaloneDir = path.join(tmpDir, "standalone");
      const r1 = await registry.exportTo("standalone", bundle, standaloneDir, "strict");
      assert.ok(r1.files_written.includes(".nexus/runtime/standalone.json"));
      assert.equal((await registry.get("standalone").validateTarget(standaloneDir)).valid, true);

      const opencodeDir = path.join(tmpDir, "opencode");
      const r2 = await registry.exportTo("opencode", bundle, opencodeDir, "strict");
      assert.ok(r2.files_written.includes("opencode.json"));
      assert.ok(r2.files_written.includes(".opencode/agent/coder.md"));
      assert.ok(r2.files_written.includes(".opencode/plugins/nexus-policy-hook.js"));
      assert.equal((await registry.get("opencode").validateTarget(opencodeDir)).valid, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("TC-10 (Copilot/VS Code): strict mode blocks requires_hooks=true, best-effort warns and exports", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-cop-"));
    try {
      const copilot = new CopilotVSCodeAdapter();
      const bundle = makeSampleBundle({ requires_hooks: true });

      await assert.rejects(
        () => copilot.exportBundle(bundle, tmpDir, "strict"),
        (err) =>
          err instanceof NexusError &&
          err.code === "NEXUS_ERR_ADAPTER_CAPABILITY" &&
          Array.isArray(err.details?.blocked_reasons) &&
          err.details.blocked_reasons.length > 0,
      );

      const bestEffort = await copilot.exportBundle(bundle, tmpDir, "best-effort");
      assert.ok(bestEffort.warnings.length > 0);
      assert.ok(bestEffort.files_written.includes(".github/copilot-instructions.md"));
      assert.ok(bestEffort.files_written.includes(".vscode/mcp.json"));
      assert.equal((await copilot.validateTarget(tmpDir)).valid, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("TC-10 (Claude Code & Cursor): supports hooks & strict export", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-cc-cur-"));
    try {
      const bundle = makeSampleBundle({ requires_hooks: true });

      const claude = new ClaudeCodeAdapter();
      const ccDir = path.join(tmpDir, "claude");
      const rCC = await claude.exportBundle(bundle, ccDir, "strict");
      assert.ok(rCC.files_written.includes("CLAUDE.md"));
      assert.ok(rCC.files_written.includes(".claude/settings.json"));
      assert.ok(rCC.files_written.includes(".claude/agents/coder.md"));
      assert.ok(rCC.files_written.includes(".mcp.json"));
      assert.equal((await claude.validateTarget(ccDir)).valid, true);

      const cursor = new CursorAdapter();
      const curDir = path.join(tmpDir, "cursor");
      const rCur = await cursor.exportBundle(bundle, curDir, "strict");
      assert.ok(rCur.files_written.includes(".cursor/rules/nexus-core.mdc"));
      assert.ok(rCur.files_written.includes(".cursor/hooks.json"));
      assert.ok(rCur.files_written.includes(".cursor/mcp.json"));
      assert.equal((await cursor.validateTarget(curDir)).valid, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("TC-10 (Codex, Windsurf, Cline, Roo Code): exports native artifacts and enforces capability warnings", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-m6-"));
    try {
      const codex = new CodexAdapter();
      const codexDir = path.join(tmpDir, "codex");
      const rCodex = await codex.exportBundle(makeSampleBundle({ requires_hooks: false }), codexDir, "strict");
      assert.ok(rCodex.files_written.includes("AGENTS.md"));
      assert.ok(rCodex.files_written.includes(".codex/config.toml"));
      assert.equal((await codex.validateTarget(codexDir)).valid, true);

      const windsurf = new WindsurfAdapter();
      const wsDir = path.join(tmpDir, "windsurf");
      const heavyBundle = makeSampleBundle({
        requires_hooks: true,
        mcp_servers: [{ id: "mega-mcp", command: "node", tool_count: 120 }],
      });
      const rWs = await windsurf.exportBundle(heavyBundle, wsDir, "best-effort");
      assert.ok(rWs.files_written.includes(".windsurfrules"));
      assert.ok(rWs.files_written.includes(".windsurf/workflows/feature-flow.md"));
      assert.ok(rWs.warnings.some((w) => w.includes("100")));
      assert.equal((await windsurf.validateTarget(wsDir)).valid, true);

      const cline = new ClineAdapter();
      const clineDir = path.join(tmpDir, "cline");
      const rCline = await cline.exportBundle(makeSampleBundle({ requires_hooks: false }), clineDir, "strict");
      assert.ok(rCline.files_written.includes(".clinerules/00-nexus-core.md"));
      assert.equal((await cline.validateTarget(clineDir)).valid, true);

      const roo = new RooCodeAdapter();
      const rooDir = path.join(tmpDir, "roo");
      const rRoo = await roo.exportBundle(makeSampleBundle({ requires_hooks: false }), rooDir, "strict");
      assert.ok(rRoo.files_written.includes(".roomodes"));
      assert.ok(rRoo.files_written.includes(".roo/rules-coder/01-nexus.md"));
      assert.equal((await roo.validateTarget(rooDir)).valid, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
