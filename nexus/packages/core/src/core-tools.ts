import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { NexusError } from "./errors.js";
import type { ToolRegistry } from "./tool-registry.js";

const execFileAsync = promisify(execFile);

export function registerCoreTools(registry: ToolRegistry): void {
  // 1. fs.read_range
  registry.register(
    {
      schema_version: "nexus/tool/v1",
      name: "fs.read_range",
      version: "1.0.0",
      description: "Read a line range from a workspace file after PolicyGate fs.read authorization.",
      input_schema: { type: "object", required: ["path"] },
      output_schema: { type: "object", required: ["path", "content", "total_lines"] },
      required_permissions: ["fs.read"],
      side_effects: "none",
      idempotent: true,
      timeout_ms: 5000,
      retry_policy: { max_retries: 0, backoff_ms: 0 },
      audit_level: "minimal",
    },
    async (input, ctx) => {
      const targetPath = String(input.path ?? "");
      ctx.policyGate.authorize({
        profileId: ctx.profileId,
        action: "fs.read",
        target: targetPath,
        runId: ctx.runId,
        taskId: ctx.taskId,
        agentId: ctx.agentId,
      });

      const { absPath, relPath } = ctx.policyGate.resolveWorkspacePath(targetPath);
      if (!fs.existsSync(absPath)) {
        throw new NexusError("NEXUS_ERR_NOT_FOUND", `File not found: ${relPath}`);
      }
      const lines = fs.readFileSync(absPath, "utf8").split(/\r?\n/);
      const start = typeof input.start_line === "number" ? Math.max(1, input.start_line) : 1;
      const end = typeof input.end_line === "number" ? Math.min(lines.length, input.end_line) : lines.length;
      return {
        path: relPath,
        start_line: start,
        end_line: end,
        total_lines: lines.length,
        content: lines.slice(start - 1, end).join("\n"),
      };
    },
  );

  // 2. fs.write_scoped
  registry.register(
    {
      schema_version: "nexus/tool/v1",
      name: "fs.write_scoped",
      version: "1.0.0",
      description: "Write UTF-8 content to a workspace file within PolicyGate fs.write allow scope.",
      input_schema: { type: "object", required: ["path", "content"] },
      output_schema: { type: "object", required: ["path", "bytes_written"] },
      required_permissions: ["fs.write"],
      side_effects: "local_write",
      idempotent: true,
      timeout_ms: 5000,
      retry_policy: { max_retries: 0, backoff_ms: 0 },
      audit_level: "full",
    },
    async (input, ctx) => {
      const targetPath = String(input.path ?? "");
      const content = String(input.content ?? "");
      ctx.policyGate.authorize({
        profileId: ctx.profileId,
        action: "fs.write",
        target: targetPath,
        runId: ctx.runId,
        taskId: ctx.taskId,
        agentId: ctx.agentId,
      });

      const { absPath, relPath } = ctx.policyGate.resolveWorkspacePath(targetPath);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, content, "utf8");
      return { path: relPath, bytes_written: Buffer.byteLength(content, "utf8") };
    },
  );

  // 3. git.diff
  registry.register(
    {
      schema_version: "nexus/tool/v1",
      name: "git.diff",
      version: "1.0.0",
      description: "Inspect git diff using execFile (no shell interpolation).",
      input_schema: { type: "object", required: [] },
      output_schema: { type: "object", required: ["diff"] },
      required_permissions: ["cmd.exec"],
      side_effects: "none",
      idempotent: true,
      timeout_ms: 10000,
      retry_policy: { max_retries: 0, backoff_ms: 0 },
      audit_level: "minimal",
    },
    async (input, ctx) => {
      const extraArgs = Array.isArray(input.args) ? input.args.map(String) : [];
      const cmdLine = ["git", "diff", ...extraArgs].join(" ");
      ctx.policyGate.authorize({
        profileId: ctx.profileId,
        action: "cmd.exec",
        target: cmdLine,
        runId: ctx.runId,
        taskId: ctx.taskId,
        agentId: ctx.agentId,
      });

      const { stdout } = await execFileAsync("git", ["diff", ...extraArgs], {
        cwd: ctx.workspaceRoot,
        timeout: 10000,
      });
      return { diff: stdout };
    },
  );

  // 4. cmd.exec_allowlisted
  registry.register(
    {
      schema_version: "nexus/tool/v1",
      name: "cmd.exec_allowlisted",
      version: "1.0.0",
      description: "Execute an allowlisted command via execFile without shell interpolation.",
      input_schema: { type: "object", required: ["command"] },
      output_schema: { type: "object", required: ["stdout", "stderr", "exit_code"] },
      required_permissions: ["cmd.exec"],
      side_effects: "local_write",
      idempotent: false,
      timeout_ms: 15000,
      retry_policy: { max_retries: 0, backoff_ms: 0 },
      audit_level: "full",
    },
    async (input, ctx) => {
      const command = String(input.command ?? "").trim();
      const args = Array.isArray(input.args) ? input.args.map(String) : [];
      const cmdLine = [command, ...args].join(" ").trim();

      ctx.policyGate.authorize({
        profileId: ctx.profileId,
        action: "cmd.exec",
        target: cmdLine,
        runId: ctx.runId,
        taskId: ctx.taskId,
        agentId: ctx.agentId,
      });

      try {
        const { stdout, stderr } = await execFileAsync(command, args, {
          cwd: ctx.workspaceRoot,
          timeout: 15000,
        });
        return { stdout, stderr, exit_code: 0 };
      } catch (err: unknown) {
        const execErr = err as { stdout?: string; stderr?: string; code?: number };
        return {
          stdout: execErr.stdout ?? "",
          stderr: execErr.stderr ?? (err instanceof Error ? err.message : String(err)),
          exit_code: typeof execErr.code === "number" ? execErr.code : 1,
        };
      }
    },
  );
}
