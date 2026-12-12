import fs from "node:fs";
import path from "node:path";
import { Orchestrator, PolicyGate, ToolRegistry, TraceLogger, registerCoreTools } from "@nexus/core";
import type { ContextBundle, TaskNode, TraceEvent } from "@nexus/core";
import {
  assertStrictCapabilities,
  writeGeneratedFile,
} from "./adapter-sdk.js";
import type {
  CanonicalBundle,
  ExportMode,
  ExportResult,
  IRuntimeAdapter,
  RuntimeCapabilities,
  ValidationTargetResult,
} from "./adapter-sdk.js";

export class StandaloneAdapter implements IRuntimeAdapter {
  readonly id = "standalone";

  declareCapabilities(): RuntimeCapabilities {
    return {
      runtime_id: "standalone",
      support_level: "native_tested",
      supports_hooks: true,
      supports_subagents: true,
      supports_mcp: true,
      supports_permission_rules: true,
      supports_os_sandbox: false,
      notes: ["Native Orchestrator + PolicyGate + TraceLogger bridge"],
    };
  }

  async exportBundle(bundle: CanonicalBundle, targetDir: string, mode: ExportMode): Promise<ExportResult> {
    const caps = this.declareCapabilities();
    const { warnings, blocked_reasons } = assertStrictCapabilities(bundle, caps, mode);
    const files_written: string[] = [];

    const manifest = {
      schema_version: "nexus/standalone-runtime/v1",
      runtime_id: "standalone",
      agents: bundle.agents.map((a) => ({
        id: a.id,
        name: a.name,
        permission_profile: a.permission_profile,
        model_hints: a.model_hints,
      })),
      workflows: bundle.workflows.map((w) => ({
        id: w.id,
        version: w.version,
        nodes: w.nodes.map((n) => n.id),
      })),
      policies: bundle.policies.map((p) => p.id),
      mcp_servers: bundle.mcp_servers ?? [],
    };

    files_written.push(
      writeGeneratedFile(targetDir, ".nexus/runtime/standalone.json", `${JSON.stringify(manifest, null, 2)}\n`),
    );

    for (const skill of bundle.skills) {
      files_written.push(
        writeGeneratedFile(targetDir, `.nexus/runtime/skills/${skill.id}.md`, `${skill.body}\n`),
      );
    }

    return {
      runtime_id: this.id,
      files_written,
      warnings,
      blocked_reasons,
    };
  }

  async validateTarget(targetDir: string): Promise<ValidationTargetResult> {
    const manifestPath = path.join(path.resolve(targetDir), ".nexus", "runtime", "standalone.json");
    if (!fs.existsSync(manifestPath)) {
      return { valid: false, issues: ["Missing .nexus/runtime/standalone.json"] };
    }
    try {
      JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      return { valid: true, issues: [] };
    } catch (err) {
      return { valid: false, issues: [err instanceof Error ? err.message : "Invalid standalone.json"] };
    }
  }

  async *invokeTask(task: TaskNode, context: ContextBundle): AsyncIterable<TraceEvent> {
    const tmpRoot = process.cwd();
    const runId = `standalone-${Date.now()}`;
    const traceLogger = new TraceLogger(tmpRoot);
    const policyGate = new PolicyGate(tmpRoot, [], traceLogger);
    const registry = new ToolRegistry(tmpRoot, policyGate, traceLogger);
    registerCoreTools(registry);

    const orch = new Orchestrator({
      workspaceRoot: tmpRoot,
      policyGate,
      toolRegistry: registry,
      traceLogger,
      executor: async () => ({ context_items: context.items.length }),
    });

    await orch.startRun({
      runId,
      workflow: {
        schema_version: "nexus/workflow/v1",
        id: `wf-${task.id}`,
        version: "1.0.0",
        trigger: "standalone-invoke",
        complexity_threshold: task.complexity,
        concurrency_limit: 1,
        approval_gates: [],
        nodes: [
          {
            id: task.id,
            title: task.title,
            complexity: task.complexity,
            risk: task.risk,
            depends_on: [],
            assigned_agent: task.assigned_agent,
            input: task.input,
            acceptance_criteria: task.acceptance_criteria,
            verifiers: task.verifiers,
            isolation: task.isolation,
            timeout_s: task.timeout_s,
            max_retries: task.max_retries,
          },
        ],
      },
    });

    for (const ev of traceLogger.readRun(runId)) {
      yield ev;
    }
  }
}
