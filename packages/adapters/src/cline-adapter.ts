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

export class ClineAdapter implements IRuntimeAdapter {
  readonly id = "cline";

  declareCapabilities(): RuntimeCapabilities {
    return {
      runtime_id: "cline",
      support_level: "adapter_supported",
      supports_hooks: false,
      supports_subagents: false,
      supports_mcp: true,
      supports_permission_rules: false,
      supports_os_sandbox: false,
      notes: ["Exports .clinerules/ markdown rules and optional cline_mcp_settings.json"],
    };
  }

  async exportBundle(bundle: CanonicalBundle, targetDir: string, mode: ExportMode): Promise<ExportResult> {
    const caps = this.declareCapabilities();
    const { warnings, blocked_reasons } = assertStrictCapabilities(bundle, caps, mode);
    const files_written: string[] = [];

    const coreRules = [
      "# NEXUS Cline Rules",
      "",
      "- Never read `.env*`, `**/*.pem`, `**/*.key`, or `**/secrets/**`.",
      "- Never modify `.nexus/policies/**`.",
      "",
      "## Workflows",
      ...bundle.workflows.map((w) => `- \`${w.id}\`: ${w.nodes.map((n) => n.id).join(" -> ")}`),
      "",
    ].join("\n");
    files_written.push(writeGeneratedFile(targetDir, ".clinerules/00-nexus-core.md", coreRules));

    for (const agent of bundle.agents) {
      const md = [
        `# Role: ${agent.name} (${agent.id})`,
        "",
        `Permission profile: \`${agent.permission_profile}\``,
        "",
        ...agent.responsibilities.map((r) => `- ${r}`),
        "",
      ].join("\n");
      files_written.push(writeGeneratedFile(targetDir, `.clinerules/${agent.id}.md`, md));
    }

    if (bundle.mcp_servers && bundle.mcp_servers.length > 0) {
      const mcpSettings = {
        mcpServers: Object.fromEntries(
          bundle.mcp_servers.map((srv) => [
            srv.id,
            { command: srv.command, args: srv.args ?? [] },
          ]),
        ),
      };
      files_written.push(
        writeGeneratedFile(
          targetDir,
          ".clinerules/cline_mcp_settings.json",
          `${JSON.stringify(mcpSettings, null, 2)}\n`,
        ),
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
    if (!fs.existsSync(path.join(root, ".clinerules", "00-nexus-core.md"))) {
      issues.push("Missing .clinerules/00-nexus-core.md");
    }
    return { valid: issues.length === 0, issues };
  }
}
