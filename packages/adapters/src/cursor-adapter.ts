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

export class CursorAdapter implements IRuntimeAdapter {
  readonly id = "cursor";

  declareCapabilities(): RuntimeCapabilities {
    return {
      runtime_id: "cursor",
      support_level: "adapter_supported",
      supports_hooks: true,
      supports_subagents: true,
      supports_mcp: true,
      supports_permission_rules: true,
      supports_os_sandbox: false,
      notes: ["Exports .cursor/rules/*.mdc, .cursor/hooks.json, .cursor/mcp.json, and .cursor/skills/"],
    };
  }

  async exportBundle(bundle: CanonicalBundle, targetDir: string, mode: ExportMode): Promise<ExportResult> {
    const caps = this.declareCapabilities();
    const { warnings, blocked_reasons } = assertStrictCapabilities(bundle, caps, mode);
    const files_written: string[] = [];

    const coreMdc = [
      "---",
      "description: NEXUS Core Security & Orchestration Rules",
      "alwaysApply: true",
      "---",
      "",
      "# NEXUS Core Rules",
      "- Never read `.env*`, `**/*.pem`, `**/*.key`, or `**/secrets/**`.",
      "- Never modify `.nexus/policies/**`.",
      "",
    ].join("\n");
    files_written.push(writeGeneratedFile(targetDir, ".cursor/rules/nexus-core.mdc", coreMdc));

    for (const agent of bundle.agents) {
      const mdc = [
        "---",
        `description: ${agent.description}`,
        "alwaysApply: false",
        "---",
        "",
        `# ${agent.name} (${agent.id})`,
        `Permission profile: \`${agent.permission_profile}\``,
        "",
        ...agent.responsibilities.map((r) => `- ${r}`),
        "",
      ].join("\n");
      files_written.push(writeGeneratedFile(targetDir, `.cursor/rules/${agent.id}.mdc`, mdc));
    }

    const hooksJson = {
      version: 1,
      hooks: {
        afterFileEdit: [{ command: "nexus audit --check-policy" }],
        afterMCPExecution: [{ command: "nexus audit --check-mcp" }],
      },
    };
    files_written.push(
      writeGeneratedFile(targetDir, ".cursor/hooks.json", `${JSON.stringify(hooksJson, null, 2)}\n`),
    );

    const mcpJson = {
      mcpServers: Object.fromEntries(
        (bundle.mcp_servers ?? []).map((srv) => [
          srv.id,
          { command: srv.command, args: srv.args ?? [] },
        ]),
      ),
    };
    files_written.push(
      writeGeneratedFile(targetDir, ".cursor/mcp.json", `${JSON.stringify(mcpJson, null, 2)}\n`),
    );

    for (const skill of bundle.skills) {
      const skillMd = [
        "---",
        `name: ${skill.name}`,
        `description: ${skill.description}`,
        "---",
        "",
        skill.body,
        "",
      ].join("\n");
      files_written.push(writeGeneratedFile(targetDir, `.cursor/skills/${skill.id}/SKILL.md`, skillMd));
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
    if (!fs.existsSync(path.join(root, ".cursor", "rules", "nexus-core.mdc"))) {
      issues.push("Missing .cursor/rules/nexus-core.mdc");
    }
    if (!fs.existsSync(path.join(root, ".cursor", "hooks.json"))) {
      issues.push("Missing .cursor/hooks.json");
    }
    return { valid: issues.length === 0, issues };
  }
}
