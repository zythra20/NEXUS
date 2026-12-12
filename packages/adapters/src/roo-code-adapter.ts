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

interface RooModesFile {
  customModes?: Array<{ slug: string }>;
}

export class RooCodeAdapter implements IRuntimeAdapter {
  readonly id = "roo-code";

  declareCapabilities(): RuntimeCapabilities {
    return {
      runtime_id: "roo-code",
      support_level: "adapter_supported",
      supports_hooks: false,
      supports_subagents: true,
      supports_mcp: true,
      supports_permission_rules: true,
      supports_os_sandbox: false,
      notes: ["Exports .roomodes and .roo/rules-{slug}/ with slug sync"],
    };
  }

  async exportBundle(bundle: CanonicalBundle, targetDir: string, mode: ExportMode): Promise<ExportResult> {
    const caps = this.declareCapabilities();
    const { warnings, blocked_reasons } = assertStrictCapabilities(bundle, caps, mode);
    const files_written: string[] = [];

    const customModes = bundle.agents.map((agent) => {
      const groups: string[] = ["read"];
      if (agent.capabilities.tools.some((t) => t.includes("write") || t.includes("edit"))) {
        groups.push("edit");
      }
      if (agent.capabilities.tools.some((t) => t.includes("cmd") || t.includes("exec"))) {
        groups.push("command");
      }
      if (bundle.mcp_servers && bundle.mcp_servers.length > 0) {
        groups.push("mcp");
      }
      return {
        slug: agent.id,
        name: agent.name,
        roleDefinition: `${agent.description}\nResponsibilities:\n${agent.responsibilities.map((r) => `- ${r}`).join("\n")}`,
        groups,
      };
    });

    files_written.push(
      writeGeneratedFile(targetDir, ".roomodes", `${JSON.stringify({ customModes }, null, 2)}\n`),
    );

    for (const agent of bundle.agents) {
      const rulesMd = [
        `# Roo Mode Rules: ${agent.name} (${agent.id})`,
        "",
        `- Permission profile: \`${agent.permission_profile}\``,
        "- Never read `.env*`, `**/*.pem`, `**/*.key`, or `**/secrets/**`.",
        "- Never modify `.nexus/policies/**`.",
        "",
      ].join("\n");
      files_written.push(writeGeneratedFile(targetDir, `.roo/rules-${agent.id}/01-nexus.md`, rulesMd));
    }

    if (bundle.mcp_servers && bundle.mcp_servers.length > 0) {
      const mcpJson = {
        mcpServers: Object.fromEntries(
          bundle.mcp_servers.map((srv) => [
            srv.id,
            { command: srv.command, args: srv.args ?? [] },
          ]),
        ),
      };
      files_written.push(
        writeGeneratedFile(targetDir, ".roo/mcp.json", `${JSON.stringify(mcpJson, null, 2)}\n`),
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
    const roomodesPath = path.join(root, ".roomodes");
    if (!fs.existsSync(roomodesPath)) {
      issues.push("Missing .roomodes");
      return { valid: false, issues };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(roomodesPath, "utf8")) as RooModesFile;
      for (const m of parsed.customModes ?? []) {
        if (!fs.existsSync(path.join(root, ".roo", `rules-${m.slug}`))) {
          issues.push(`Missing .roo/rules-${m.slug} directory`);
        }
      }
    } catch {
      issues.push("Invalid JSON in .roomodes");
    }
    return { valid: issues.length === 0, issues };
  }
}
