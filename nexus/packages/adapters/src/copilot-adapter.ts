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

export class CopilotVSCodeAdapter implements IRuntimeAdapter {
  readonly id = "copilot-vscode";

  declareCapabilities(): RuntimeCapabilities {
    return {
      runtime_id: "copilot-vscode",
      support_level: "native_tested",
      supports_hooks: false,
      supports_subagents: true,
      supports_mcp: true,
      supports_permission_rules: false,
      supports_os_sandbox: false,
      notes: [
        "Exports .github/copilot-instructions.md, .github/instructions/*.instructions.md, .github/skills/, and .vscode/mcp.json",
        "Native PreToolUse hooks are not supported; strict mode blocks bundles with requires_hooks=true",
      ],
    };
  }

  async exportBundle(bundle: CanonicalBundle, targetDir: string, mode: ExportMode): Promise<ExportResult> {
    const caps = this.declareCapabilities();
    const { warnings, blocked_reasons } = assertStrictCapabilities(bundle, caps, mode);
    const files_written: string[] = [];

    const repoInstructions = [
      "# NEXUS Copilot Instructions",
      "",
      "## Mandatory Security Invariants",
      "- Never read or expose `.env`, `.env.*`, `**/*.pem`, `**/*.key`, or `**/secrets/**`.",
      "- Never modify `.nexus/policies/**`.",
      "",
      "## Available Agents",
      ...bundle.agents.map((a) => `- **${a.name}** (\`${a.id}\`): ${a.description}`),
      "",
    ].join("\n");
    files_written.push(
      writeGeneratedFile(targetDir, ".github/copilot-instructions.md", repoInstructions),
    );

    for (const agent of bundle.agents) {
      const instr = [
        "---",
        "applyTo: \"**/*\"",
        "---",
        "",
        `# Agent: ${agent.name}`,
        `Permission Profile: \`${agent.permission_profile}\``,
        "",
        "## Responsibilities",
        ...agent.responsibilities.map((r) => `- ${r}`),
        "",
      ].join("\n");
      files_written.push(
        writeGeneratedFile(targetDir, `.github/instructions/${agent.id}.instructions.md`, instr),
      );
    }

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
      files_written.push(writeGeneratedFile(targetDir, `.github/skills/${skill.id}/SKILL.md`, skillMd));
    }

    const mcpJson = {
      servers: Object.fromEntries(
        (bundle.mcp_servers ?? []).map((s) => [
          s.id,
          { command: s.command, args: s.args ?? [] },
        ]),
      ),
    };
    files_written.push(
      writeGeneratedFile(targetDir, ".vscode/mcp.json", `${JSON.stringify(mcpJson, null, 2)}\n`),
    );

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
    if (!fs.existsSync(path.join(root, ".github", "copilot-instructions.md"))) {
      issues.push("Missing .github/copilot-instructions.md");
    }
    if (!fs.existsSync(path.join(root, ".vscode", "mcp.json"))) {
      issues.push("Missing .vscode/mcp.json");
    }
    return { valid: issues.length === 0, issues };
  }
}
