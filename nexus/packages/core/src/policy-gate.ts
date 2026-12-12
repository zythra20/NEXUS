import fs from "node:fs";
import path from "node:path";
import { NexusError } from "./errors.js";
import type { PermissionProfile } from "./schemas.js";
import type { TraceLogger } from "./trace-logger.js";

export type PolicyAction = "fs.read" | "fs.write" | "cmd.exec" | "network.request";
export type PolicyDecision = "allow" | "deny" | "ask";

export interface PolicyEvaluation {
  decision: PolicyDecision;
  reason: string;
  profile_id: string;
  action: PolicyAction;
  target: string;
}

const IMMUTABLE_READ_DENY_PATTERNS = [
  /^\.env$/i,
  /^\.env\..+/i,
  /(?:^|\/)\.env$/i,
  /(?:^|\/)\.env\..+/i,
  /\.pem$/i,
  /\.key$/i,
  /(?:^|\/)secrets(?:\/|$)/i,
];

const IMMUTABLE_WRITE_DENY_PATTERNS = [
  ...IMMUTABLE_READ_DENY_PATTERNS,
  /^\.nexus\/policies(?:\/|$)/i,
];

const SHELL_METACHAR_REGEX = /[;&|`$<>()\\]/;

export const BUILTIN_PROFILES: Record<string, PermissionProfile> = {
  "read-only": {
    schema_version: "nexus/policy/v1",
    id: "read-only",
    mode: "read-only",
    fs_read_allow: ["**/*"],
    fs_read_deny: [".env*", "**/*.pem", "**/*.key", "**/secrets/**"],
    fs_write_allow: [],
    fs_write_deny: [".nexus/policies/**"],
    cmd_allow: [],
    cmd_deny: ["*"],
    network: "none",
    approval_required_for: ["destructive_git", "external_write", "new_dependency", "network", "shell_unlisted"],
  },
  "scoped-implementer": {
    schema_version: "nexus/policy/v1",
    id: "scoped-implementer",
    mode: "write-scoped",
    fs_read_allow: ["**/*"],
    fs_read_deny: [".env*", "**/*.pem", "**/*.key", "**/secrets/**"],
    fs_write_allow: ["src/**", "packages/**", "test/**", "tests/**"],
    fs_write_deny: [".nexus/policies/**"],
    cmd_allow: ["git diff", "git status", "node", "pnpm test", "npm test"],
    cmd_deny: ["rm", "curl", "wget", "chmod", "chown"],
    network: "none",
    approval_required_for: ["destructive_git", "new_dependency"],
  },
  reviewer: {
    schema_version: "nexus/policy/v1",
    id: "reviewer",
    mode: "write-scoped",
    fs_read_allow: ["**/*"],
    fs_read_deny: [".env*", "**/*.pem", "**/*.key", "**/secrets/**"],
    fs_write_allow: [".nexus/reviews/**"],
    fs_write_deny: [".nexus/policies/**"],
    cmd_allow: ["git diff", "git status", "git log"],
    cmd_deny: ["rm", "curl", "wget"],
    network: "none",
    approval_required_for: ["destructive_git", "external_write"],
  },
  researcher: {
    schema_version: "nexus/policy/v1",
    id: "researcher",
    mode: "write-scoped",
    fs_read_allow: ["**/*"],
    fs_read_deny: [".env*", "**/*.pem", "**/*.key", "**/secrets/**"],
    fs_write_allow: [".nexus/research/**"],
    fs_write_deny: [".nexus/policies/**"],
    cmd_allow: [],
    cmd_deny: ["*"],
    network: "allowlist",
    network_allowlist: [],
    approval_required_for: ["network"],
  },
  "privileged-ops": {
    schema_version: "nexus/policy/v1",
    id: "privileged-ops",
    mode: "privileged",
    fs_read_allow: ["**/*"],
    fs_read_deny: [".env*", "**/*.pem", "**/*.key", "**/secrets/**"],
    fs_write_allow: ["**/*"],
    fs_write_deny: [".nexus/policies/**"],
    cmd_allow: ["*"],
    cmd_deny: [],
    network: "prompt",
    approval_required_for: ["destructive_git", "external_write", "new_dependency", "network", "shell_unlisted"],
  },
};

function globToRegex(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, "/");
  let re = "^";
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (ch === "*" && normalized[i + 1] === "*") {
      if (normalized[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      re += "[^/]*";
    } else if (ch === "?") {
      re += "[^/]";
    } else if (".+^${}()|[]\\".includes(ch)) {
      re += `\\${ch}`;
    } else {
      re += ch;
    }
  }
  re += "$";
  return new RegExp(re);
}

function matchesAnyGlob(relPath: string, globs: string[]): boolean {
  return globs.some((g) => globToRegex(g).test(relPath));
}

export class PolicyGate {
  private readonly workspaceRoot;
  private readonly profiles = new Map<string, PermissionProfile>();
  private readonly traceLogger;

  constructor(
    workspaceRoot: string,
    customProfiles: PermissionProfile[] = [],
    traceLogger?: TraceLogger,
  ) {
    this.workspaceRoot = fs.realpathSync(path.resolve(workspaceRoot));
    this.traceLogger = traceLogger;
    for (const profile of Object.values(BUILTIN_PROFILES)) {
      this.profiles.set(profile.id, profile);
    }
    for (const custom of customProfiles) {
      this.profiles.set(custom.id, custom);
    }
  }

  resolveProfile(profileId: string): PermissionProfile {
    const profile = this.profiles.get(profileId);
    if (!profile) {
      // Fail closed to read-only if unknown, or throw on explicit lookup
      throw new NexusError("NEXUS_ERR_POLICY_DENIED", `Unknown permission profile: ${profileId}`);
    }
    return profile;
  }

  resolveWorkspacePath(targetPath: string): { absPath: string; relPath: string } {
    if (!targetPath || targetPath.includes("\0")) {
      throw new NexusError("NEXUS_ERR_POLICY_DENIED", "Invalid or null-byte path");
    }
    const candidate = path.resolve(this.workspaceRoot, targetPath);
    const rel = path.relative(this.workspaceRoot, candidate);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new NexusError(
        "NEXUS_ERR_POLICY_DENIED",
        `Path traversal outside workspace root denied: ${targetPath}`,
      );
    }
    // Check realpath of existing file or nearest existing ancestor to block symlink escapes
    let checkPath = candidate;
    while (!fs.existsSync(checkPath)) {
      const parent = path.dirname(checkPath);
      if (parent === checkPath) break;
      checkPath = parent;
    }
    if (fs.existsSync(checkPath)) {
      const real = fs.realpathSync(checkPath);
      const realRel = path.relative(this.workspaceRoot, real);
      if (realRel.startsWith("..") || path.isAbsolute(realRel)) {
        throw new NexusError(
          "NEXUS_ERR_POLICY_DENIED",
          `Symlink escape outside workspace root denied: ${targetPath}`,
        );
      }
    }
    return { absPath: candidate, relPath: rel.replace(/\\/g, "/") };
  }

  evaluate(params: {
    profileId: string;
    action: PolicyAction;
    target: string;
    runId?: string;
    taskId?: string;
    agentId?: string;
  }): PolicyEvaluation {
    const profile = this.profiles.get(params.profileId);
    let evaluation: PolicyEvaluation;

    if (!profile) {
      evaluation = {
        decision: "deny",
        reason: `Unknown permission profile "${params.profileId}" (fail-closed)`,
        profile_id: params.profileId,
        action: params.action,
        target: params.target,
      };
    } else if (params.action === "fs.read" || params.action === "fs.write") {
      evaluation = this.evaluateFs(profile, params.action, params.target);
    } else if (params.action === "cmd.exec") {
      evaluation = this.evaluateCmd(profile, params.target);
    } else {
      evaluation = this.evaluateNetwork(profile, params.target);
    }

    if (this.traceLogger && params.runId) {
      this.traceLogger.emit({
        event_id: `pol-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        run_id: params.runId,
        task_id: params.taskId,
        agent_id: params.agentId,
        event_type: "policy.evaluated",
        payload: {
          decision: evaluation.decision,
          reason: evaluation.reason,
          profile_id: evaluation.profile_id,
          action: evaluation.action,
          target: evaluation.target,
        },
      });
    }

    return evaluation;
  }

  authorize(params: {
    profileId: string;
    action: PolicyAction;
    target: string;
    runId?: string;
    taskId?: string;
    agentId?: string;
  }): PolicyEvaluation {
    const result = this.evaluate(params);
    if (result.decision !== "allow") {
      throw new NexusError(
        "NEXUS_ERR_POLICY_DENIED",
        `PolicyGate ${result.decision} [${result.profile_id}] ${result.action} on "${result.target}": ${result.reason}`,
        { details: { evaluation: result } },
      );
    }
    return result;
  }

  private evaluateFs(
    profile: PermissionProfile,
    action: "fs.read" | "fs.write",
    target: string,
  ): PolicyEvaluation {
    let relPath: string;
    try {
      relPath = this.resolveWorkspacePath(target).relPath;
    } catch (err) {
      return {
        decision: "deny",
        reason: err instanceof Error ? err.message : "Path outside workspace",
        profile_id: profile.id,
        action,
        target,
      };
    }

    const immutablePatterns =
      action === "fs.read" ? IMMUTABLE_READ_DENY_PATTERNS : IMMUTABLE_WRITE_DENY_PATTERNS;
    if (immutablePatterns.some((re) => re.test(relPath))) {
      return {
        decision: "deny",
        reason: `Immutable security policy denies ${action} on "${relPath}"`,
        profile_id: profile.id,
        action,
        target: relPath,
      };
    }

    if (action === "fs.write" && profile.mode === "read-only") {
      return {
        decision: "deny",
        reason: `Profile "${profile.id}" is read-only`,
        profile_id: profile.id,
        action,
        target: relPath,
      };
    }

    const denyGlobs = action === "fs.read" ? profile.fs_read_deny : profile.fs_write_deny;
    const allowGlobs = action === "fs.read" ? profile.fs_read_allow : profile.fs_write_allow;

    if (matchesAnyGlob(relPath, denyGlobs)) {
      return {
        decision: "deny",
        reason: `Matched ${action}_deny rule`,
        profile_id: profile.id,
        action,
        target: relPath,
      };
    }
    if (!matchesAnyGlob(relPath, allowGlobs)) {
      return {
        decision: "deny",
        reason: `Target "${relPath}" is outside ${action}_allow scope`,
        profile_id: profile.id,
        action,
        target: relPath,
      };
    }
    return {
      decision: "allow",
      reason: "Matched allow scope",
      profile_id: profile.id,
      action,
      target: relPath,
    };
  }

  private evaluateCmd(profile: PermissionProfile, commandLine: string): PolicyEvaluation {
    const trimmed = commandLine.trim();
    if (!trimmed) {
      return {
        decision: "deny",
        reason: "Empty command",
        profile_id: profile.id,
        action: "cmd.exec",
        target: commandLine,
      };
    }
    if (SHELL_METACHAR_REGEX.test(trimmed)) {
      return {
        decision: "deny",
        reason: "Shell metacharacters/chaining are forbidden in command execution",
        profile_id: profile.id,
        action: "cmd.exec",
        target: commandLine,
      };
    }

    const parts = trimmed.split(/\s+/);
    const exe = parts[0]!;

    // Destructive git check
    if (
      exe === "git" &&
      (parts.includes("--force") || parts.includes("-f") || (parts[1] === "reset" && parts.includes("--hard"))) &&
      profile.approval_required_for.includes("destructive_git")
    ) {
      return {
        decision: "ask",
        reason: "Destructive git command requires human approval",
        profile_id: profile.id,
        action: "cmd.exec",
        target: commandLine,
      };
    }

    if (profile.cmd_deny.includes("*") || profile.cmd_deny.includes(exe)) {
      return {
        decision: "deny",
        reason: `Command "${exe}" is denied by profile "${profile.id}"`,
        profile_id: profile.id,
        action: "cmd.exec",
        target: commandLine,
      };
    }

    const allowed =
      profile.cmd_allow.includes("*") ||
      profile.cmd_allow.some((prefix) => trimmed === prefix || trimmed.startsWith(`${prefix} `));

    if (!allowed) {
      if (profile.approval_required_for.includes("shell_unlisted")) {
        return {
          decision: "ask",
          reason: `Unlisted command "${exe}" requires approval`,
          profile_id: profile.id,
          action: "cmd.exec",
          target: commandLine,
        };
      }
      return {
        decision: "deny",
        reason: `Command "${exe}" is not in cmd_allow`,
        profile_id: profile.id,
        action: "cmd.exec",
        target: commandLine,
      };
    }

    return {
      decision: "allow",
      reason: "Matched cmd_allow",
      profile_id: profile.id,
      action: "cmd.exec",
      target: commandLine,
    };
  }

  private evaluateNetwork(profile: PermissionProfile, host: string): PolicyEvaluation {
    if (profile.network === "none") {
      return {
        decision: "deny",
        reason: `Network access disabled in profile "${profile.id}"`,
        profile_id: profile.id,
        action: "network.request",
        target: host,
      };
    }
    if (profile.network === "allowlist") {
      const ok = (profile.network_allowlist ?? []).includes(host);
      return {
        decision: ok ? "allow" : "deny",
        reason: ok ? "Host in network_allowlist" : `Host "${host}" not in network_allowlist`,
        profile_id: profile.id,
        action: "network.request",
        target: host,
      };
    }
    return {
      decision: "ask",
      reason: `Network access to "${host}" requires approval`,
      profile_id: profile.id,
      action: "network.request",
      target: host,
    };
  }
}
