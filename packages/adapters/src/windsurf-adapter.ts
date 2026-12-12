import fs from "node:fs";
import path from "node:path";
import { assertStrictCapabilities, writeGeneratedFile } from "./adapter-sdk.js";
import type {
  CanonicalBundle,
  ExportMode,
  ExportResult,
  IRuntimeAdapter,
  RuntimeCapabilities,
  ValidationTargetResult,
} from "./adapter-sdk.js";

export class WindsurfAdapter implements IRuntimeAdapter {
  readonly id = "windsurf";

  declareCapabilities(): RuntimeCapabilities {
    return {
      runtime_id: "windsurf",
      support_level: "adapter_supported",
      supports_hooks: false,
      supports_subagents: false,
      supports_mcp: true,
      supports_permission_rules: false,
      supports_os_sandbox: false,
      max_mcp_tools: 100,
      notes: ["Exports .windsurfrules, .windsurf/rules/, .windsurf/workflows/; enforces 100-tool MCP cap warning"],
    };
  }

  async exportBundle(bundle: CanonicalBundle, targetDir: string, mode: ExportMode): Promise<ExportResult> {
    const caps = this.declareCapabilities();
    const { warnings, blocked_reasons } = assertStrictCapabilities(bundle, caps, mode);
    const files_written: string[] = [];

    const windsurfRules = [
      "# NEXUS Windsurf Rules",
      "",
      "- Never read `.env*`, `**/*.pem`, `**/*.key`, or `**/secrets/**`.",
      "- Never modify `.nexus/policies/**`.",
      "",
      "## Agents",
      ...bundle.agents.map((a) => `- ${a.id}: ${a.description} (${a.permission_profile})`),
      "",
    ].join("\n");
    files_written.push(writeGeneratedFile(targetDir, ".windsurfrules", windsurfRules));

    for (const agent of bundle.agents) {
      const ruleMd = [
        `# ${agent.name}`,
        "",
        `Permission profile: \`${agent.permission_profile}\``,
        "",
        ...agent.responsibilities.map((r) => `- ${r}`),
        "",
      ].join("\n");
      files_written.push(writeGeneratedFile(targetDir, `.windsurf/rules/${agent.id}.md`, ruleMd));
    }

    for (const wf of bundle.workflows) {
      const wfMd = [
        `# Workflow: ${wf.id}`,
        "",
        ...wf.nodes.map((n, idx) => `${idx + 1}. **${n.id}** (${n.assigned_agent}): ${n.title}`),
        "",
      ].join("\n");
      files_written.push(writeGeneratedFile(targetDir, `.windsurf/workflows/${wf.id}.md`, wfMd));
    }

    if (bundle.mcp_servers && bundle.mcp_servers.length > 0) {
      const mcpConfig = {
        mcpServers: Object.fromEntries(
          bundle.mcp_servers.map((srv) => [
            srv.id,
            { command: srv.command, args: srv.args ?? [] },
          ]),
        ),
      };
      files_written.push(
        writeGeneratedFile(targetDir, ".windsurf/mcp_config.json", `${JSON.stringify(mcpConfig, null, 2)}\n`),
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
    const root = path.resolve(targetDir);
    const issues: string[] = [];
    if (!fs.existsSync(path.join(root, ".windsurfrules"))) {
      issues.push("Missing .windsurfrules");
    }
    if (!fs.existsSync(path.join(root, ".windsurf", "rules"))) {
      issues.push("Missing .windsurf/rules directory");
    }
    return { valid: issues.length === 0, issues };
  }
}
