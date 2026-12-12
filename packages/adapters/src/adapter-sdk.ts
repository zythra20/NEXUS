import fs from "node:fs";
import path from "node:path";
import { NexusError } from "@nexus/core";
import type {
  AgentSpec,
  ContextBundle,
  PermissionProfile,
  SkillSpec,
  TaskNode,
  TraceEvent,
  WorkflowSpec,
} from "@nexus/core";

export type ExportMode = "strict" | "best-effort";
export type SupportLevel = "native_tested" | "adapter_supported" | "experimental" | "unsupported";

export interface RuntimeCapabilities {
  runtime_id: string;
  support_level: SupportLevel;
  supports_hooks: boolean;
  supports_subagents: boolean;
  supports_mcp: boolean;
  supports_permission_rules: boolean;
  supports_os_sandbox: boolean;
  max_mcp_tools?: number;
  notes?: string[];
}

export interface ExportResult {
  runtime_id: string;
  files_written: string[];
  warnings: string[];
  blocked_reasons: string[];
}

export interface McpServerConfig {
  id: string;
  command: string;
  args?: string[];
  tool_count?: number;
}

export interface CanonicalBundle {
  agents: AgentSpec[];
  workflows: WorkflowSpec[];
  policies: PermissionProfile[];
  skills: SkillSpec[];
  mcp_servers?: McpServerConfig[];
  requires_hooks?: boolean;
  requires_subagents?: boolean;
}

export interface ValidationTargetResult {
  valid: boolean;
  issues: string[];
}

export interface IRuntimeAdapter {
  readonly id: string;
  declareCapabilities(): RuntimeCapabilities;
  exportBundle(bundle: CanonicalBundle, targetDir: string, mode: ExportMode): Promise<ExportResult>;
  validateTarget(targetDir: string): Promise<ValidationTargetResult>;
  invokeTask?(task: TaskNode, context: ContextBundle): AsyncIterable<TraceEvent>;
}

export function evaluateCapabilityGap(
  bundle: CanonicalBundle,
  caps: RuntimeCapabilities,
): { warnings: string[]; blocked_reasons: string[] } {
  const warnings: string[] = [];
  const blocked_reasons: string[] = [];

  const needsHooks = Boolean(bundle.requires_hooks);
  if (needsHooks && !caps.supports_hooks) {
    const msg = `Runtime "${caps.runtime_id}" does not support native hooks (supports_hooks=false)`;
    blocked_reasons.push(msg);
    warnings.push(`${msg}; exported without hook enforcement`);
  }

  const needsSubagents =
    Boolean(bundle.requires_subagents) || bundle.agents.some((a) => a.delegation.can_delegate);
  if (needsSubagents && !caps.supports_subagents) {
    const msg = `Runtime "${caps.runtime_id}" does not support subagents (supports_subagents=false)`;
    blocked_reasons.push(msg);
    warnings.push(`${msg}; delegation flattened to single-agent instructions`);
  }

  const mcpCount = bundle.mcp_servers?.length ?? 0;
  if (mcpCount > 0 && !caps.supports_mcp) {
    const msg = `Runtime "${caps.runtime_id}" does not support MCP servers (supports_mcp=false)`;
    blocked_reasons.push(msg);
    warnings.push(`${msg}; MCP config omitted`);
  }

  if (caps.max_mcp_tools !== undefined && bundle.mcp_servers) {
    const totalTools = bundle.mcp_servers.reduce((acc, s) => acc + (s.tool_count ?? 1), 0);
    if (totalTools > caps.max_mcp_tools) {
      warnings.push(
        `MCP tool count (${totalTools}) exceeds "${caps.runtime_id}" limit (${caps.max_mcp_tools})`,
      );
    }
  }

  if (bundle.policies.length > 0 && !caps.supports_permission_rules) {
    warnings.push(
      `Runtime "${caps.runtime_id}" lacks native permission rules; policy constraints documented in instructions only`,
    );
  }

  return { warnings, blocked_reasons };
}

export function assertStrictCapabilities(
  bundle: CanonicalBundle,
  caps: RuntimeCapabilities,
  mode: ExportMode,
): { warnings: string[]; blocked_reasons: string[] } {
  const { warnings, blocked_reasons } = evaluateCapabilityGap(bundle, caps);
  if (mode === "strict" && blocked_reasons.length > 0) {
    throw new NexusError(
      "NEXUS_ERR_ADAPTER_CAPABILITY",
      `Strict export blocked for "${caps.runtime_id}": ${blocked_reasons.join("; ")}`,
      { details: { runtime_id: caps.runtime_id, blocked_reasons } },
    );
  }
  return { warnings: mode === "best-effort" ? warnings : [], blocked_reasons: [] };
}

export function writeGeneratedFile(targetDir: string, relPath: string, content: string): string {
  const root = path.resolve(targetDir);
  const abs = path.resolve(root, relPath);
  if (abs !== root && !abs.startsWith(`${root}${path.sep}`)) {
    throw new NexusError("NEXUS_ERR_POLICY_DENIED", `Path traversal blocked in adapter export: ${relPath}`);
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
  return relPath;
}

export class AdapterRegistry {
  private readonly adapters;

  constructor() {
    this.adapters = new Map<string, IRuntimeAdapter>();
  }

  register(adapter: IRuntimeAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(runtimeId: string): IRuntimeAdapter {
    const adapter = this.adapters.get(runtimeId);
    if (!adapter) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `Runtime adapter not found: ${runtimeId}`);
    }
    return adapter;
  }

  list(): RuntimeCapabilities[] {
    return Array.from(this.adapters.values()).map((a) => a.declareCapabilities());
  }

  async exportTo(
    runtimeId: string,
    bundle: CanonicalBundle,
    targetDir: string,
    mode: ExportMode = "best-effort",
  ): Promise<ExportResult> {
    return this.get(runtimeId).exportBundle(bundle, targetDir, mode);
  }
}
