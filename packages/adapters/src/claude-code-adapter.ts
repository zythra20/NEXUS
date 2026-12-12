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

export class ClaudeCodeAdapter implements IRuntimeAdapter {
  readonly id = "claude-code";

  declareCapabilities(): RuntimeCapabilities {
    return {
      runtime_id: "claude-code",
      support_level: "adapter_supported",
      supports_hooks: true,
      supports_subagents: true,
      supports_mcp: true,
      supports_permission_rules: true,
      supports_os_sandbox: false,
      notes: ["Exports CLAUDE.md, .claude/agents/*.md, .claude/skills/, .claude/settings.json, and .mcp.json"],
    };
  }

  async exportBundle(bundle: CanonicalBundle, targetDir: string, mode: ExportMode): Promise<ExportResult> {
    const caps = this.declareCapabilities();
    const { warnings, blocked_reasons } = assertStrictCapabilities(bundle, caps, mode);
    const files_written: string[] = [];

    const claudeMd = [
      "# NEXUS Claude Code Instructions",
      "",
      "## Immutable Security Rules",
      "- Never read or exfiltrate `.env*`, `**/*.pem`, `**/*.key`, or `**/secrets/**`.",
      "- Never modify `.nexus/policies/**`.",
      "",
      "## Agents",
      ...bundle.agents.map((a) => `- \`${a.id}\`: ${a.description} (profile: \`${a.permission_profile}\`)`),
      "",
      "## Workflows",
      ...bundle.workflows.map((w) => `- \`${w.id}\` (${w.nodes.length} nodes, trigger: ${w.trigger})`),
      "",
    ].join("\n");
    files_written.push(writeGeneratedFile(targetDir, "CLAUDE.md", claudeMd));

    for (const agent of bundle.agents) {
      const md = [
        "---",
        `name: ${agent.id}`,
        `description: ${agent.description}`,
        `tools: ${agent.capabilities.tools.join(", ")}`,
        "---",
        "",
        `# ${agent.name}`,
        "",
        "## Responsibilities",
        ...agent.responsibilities.map((r) => `- ${r}`),
        "",
        "## Non-Responsibilities",
        ...agent.non_responsibilities.map((r) => `- ${r}`),
        "",
      ].join("\n");
      files_written.push(writeGeneratedFile(targetDir, `.claude/agents/${agent.id}.md`, md));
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
      files_written.push(writeGeneratedFile(targetDir, `.claude/skills/${skill.id}/SKILL.md`, skillMd));
    }

    const settings = {
      permissions: {
        allow: ["Read(src/**)", "Read(packages/**)", "Edit(src/**)", "Edit(packages/**)"],
        ask: ["Bash(git *)", "Bash(npm test)", "Bash(pnpm test)"],
        deny: [
          "Read(.env)",
          "Read(.env.*)",
          "Read(**/*.pem)",
          "Read(**/*.key)",
          "Read(**/secrets/**)",
          "Edit(.nexus/policies/**)",
          "Write(.nexus/policies/**)",
        ],
      },
      hooks: {
        PreToolUse: [
          {
            matcher: "Read|Edit|Write|Bash",
            hooks: [{ type: "command", command: "nexus audit --check-policy" }],
          },
        ],
        SessionStart: [
          {
            matcher: "compact",
            hooks: [{ type: "command", command: "nexus status --summary" }],
          },
        ],
      },
    };
    files_written.push(
      writeGeneratedFile(targetDir, ".claude/settings.json", `${JSON.stringify(settings, null, 2)}\n`),
    );

    if (bundle.mcp_servers && bundle.mcp_servers.length > 0) {
      const mcpConfig = {
        mcpServers: Object.fromEntries(
          bundle.mcp_servers.map((srv) => [srv.id, { command: srv.command, args: srv.args ?? [] }]),
        ),
      };
      files_written.push(
        writeGeneratedFile(targetDir, ".mcp.json", `${JSON.stringify(mcpConfig, null, 2)}\n`),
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
    if (!fs.existsSync(path.join(root, "CLAUDE.md"))) {
      issues.push("Missing CLAUDE.md");
    }
    if (!fs.existsSync(path.join(root, ".claude", "settings.json"))) {
      issues.push("Missing .claude/settings.json");
    }
    return { valid: issues.length === 0, issues };
  }
}
