import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { PolicyGate } from "./policy-gate.js";
import type { TaskNode, VerifierRule } from "./schemas.js";
import type { TraceLogger } from "./trace-logger.js";

const execFileAsync = promisify(execFile);
const SHELL_METACHAR_REGEX = /[;&|`$<>()\\]/;

export interface VerificationRuleResult {
  rule_id: string;
  type: VerifierRule["type"];
  required: boolean;
  passed: boolean;
  detail: string;
}

export interface VerificationReport {
  task_id: string;
  passed: boolean;
  results: VerificationRuleResult[];
  summary: string;
}

export class Verifier {
  private readonly workspaceRoot;
  private readonly policyGate;
  private readonly traceLogger;

  constructor(workspaceRoot: string, policyGate?: PolicyGate, traceLogger?: TraceLogger) {
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.policyGate = policyGate;
    this.traceLogger = traceLogger;
  }

  async verify(
    task: TaskNode,
    worktreeDir?: string,
    runId?: string,
    profileId = "scoped-implementer",
  ): Promise<VerificationReport> {
    const targetDir = worktreeDir ? path.resolve(worktreeDir) : this.workspaceRoot;
    const results: VerificationRuleResult[] = [];

    for (const rule of task.verifiers) {
      if (rule.type === "command") {
        results.push(await this.runCommandRule(rule, targetDir, profileId, runId, task.id));
      } else if (rule.type === "file_exists") {
        results.push(this.runFileExistsRule(rule, targetDir));
      } else if (rule.type === "git_diff_clean") {
        results.push(await this.runGitDiffCleanRule(rule, targetDir));
      } else if (rule.type === "schema") {
        results.push(this.runSchemaRule(rule, targetDir));
      }
    }

    const passed = results.every((r) => r.passed || !r.required);
    const failedRequired = results.filter((r) => !r.passed && r.required);
    const summary = passed
      ? `All ${results.length} verification checks passed`
      : `Verification failed (${failedRequired.length} required check(s) failed): ${failedRequired
          .map((f) => `${f.rule_id}: ${f.detail}`)
          .join("; ")}`;

    if (this.traceLogger && runId) {
      this.traceLogger.emit({
        event_id: `ver-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        run_id: runId,
        task_id: task.id,
        agent_id: task.assigned_agent,
        event_type: "verification.completed",
        payload: {
          passed,
          summary,
          results,
        },
      });
    }

    return {
      task_id: task.id,
      passed,
      results,
      summary,
    };
  }

  private async runCommandRule(
    rule: VerifierRule,
    targetDir: string,
    profileId: string,
    runId?: string,
    taskId?: string,
  ): Promise<VerificationRuleResult> {
    const cmdStr = rule.command?.trim() ?? "";
    if (!cmdStr) {
      return {
        rule_id: rule.id,
        type: rule.type,
        required: rule.required,
        passed: false,
        detail: "Missing command in VerifierRule",
      };
    }

    if (SHELL_METACHAR_REGEX.test(cmdStr)) {
      return {
        rule_id: rule.id,
        type: rule.type,
        required: rule.required,
        passed: false,
        detail: "Blocked shell metacharacters in verification command",
      };
    }

    if (this.policyGate) {
      const evaluation = this.policyGate.evaluate({
        profileId,
        action: "cmd.exec",
        target: cmdStr,
        runId,
        taskId,
      });
      if (evaluation.decision !== "allow") {
        return {
          rule_id: rule.id,
          type: rule.type,
          required: rule.required,
          passed: false,
          detail: `PolicyGate ${evaluation.decision}: ${evaluation.reason}`,
        };
      }
    }

    const parts = cmdStr.split(/\s+/);
    const bin = parts[0];
    const args = parts.slice(1);
    try {
      const { stdout } = await execFileAsync(bin, args, { cwd: targetDir, timeout: 30000 });
      return {
        rule_id: rule.id,
        type: rule.type,
        required: rule.required,
        passed: true,
        detail: stdout.trim().slice(0, 500) || "exit 0",
      };
    } catch (err) {
      const execErr = err as { stderr?: string; stdout?: string; message?: string };
      const detail = (execErr.stderr || execErr.stdout || execErr.message || "command failed").trim().slice(0, 500);
      return {
        rule_id: rule.id,
        type: rule.type,
        required: rule.required,
        passed: false,
        detail,
      };
    }
  }

  private runFileExistsRule(rule: VerifierRule, targetDir: string): VerificationRuleResult {
    const rel = rule.command?.trim() ?? "";
    const resolved = path.resolve(targetDir, rel);
    const inside = resolved === targetDir || resolved.startsWith(`${targetDir}${path.sep}`);
    if (!rel || !inside) {
      return {
        rule_id: rule.id,
        type: rule.type,
        required: rule.required,
        passed: false,
        detail: `Invalid file_exists path: "${rel}"`,
      };
    }
    const exists = fs.existsSync(resolved);
    return {
      rule_id: rule.id,
      type: rule.type,
      required: rule.required,
      passed: exists,
      detail: exists ? `Found ${rel}` : `Missing ${rel}`,
    };
  }

  private async runGitDiffCleanRule(rule: VerifierRule, targetDir: string): Promise<VerificationRuleResult> {
    try {
      const { stdout } = await execFileAsync("git", ["status", "--porcelain"], { cwd: targetDir });
      const dirtyLines = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.endsWith(".nexus/"));
      return {
        rule_id: rule.id,
        type: rule.type,
        required: rule.required,
        passed: dirtyLines.length === 0,
        detail: dirtyLines.length === 0 ? "Working tree clean" : `Dirty files: ${dirtyLines.join(", ")}`,
      };
    } catch (err) {
      return {
        rule_id: rule.id,
        type: rule.type,
        required: rule.required,
        passed: false,
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private runSchemaRule(rule: VerifierRule, targetDir: string): VerificationRuleResult {
    const rel = rule.command?.trim() ?? "";
    const resolved = path.resolve(targetDir, rel);
    const inside = resolved === targetDir || resolved.startsWith(`${targetDir}${path.sep}`);
    if (!rel || !inside || !fs.existsSync(resolved)) {
      return {
        rule_id: rule.id,
        type: rule.type,
        required: rule.required,
        passed: false,
        detail: `Schema target file not found: "${rel}"`,
      };
    }
    try {
      JSON.parse(fs.readFileSync(resolved, "utf8"));
      return {
        rule_id: rule.id,
        type: rule.type,
        required: rule.required,
        passed: true,
        detail: `Valid JSON at ${rel}`,
      };
    } catch (err) {
      return {
        rule_id: rule.id,
        type: rule.type,
        required: rule.required,
        passed: false,
        detail: err instanceof Error ? err.message : "Invalid JSON",
      };
    }
  }
}
