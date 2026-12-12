import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  NexusError,
  PolicyGate,
  ToolRegistry,
  TraceLogger,
  registerCoreTools,
} from "../dist/index.js";

function setupWorkspace() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-m2-"));
  fs.mkdirSync(path.join(tmp, "src"), { recursive: true });
  fs.mkdirSync(path.join(tmp, ".nexus", "policies"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "secrets"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "src", "app.ts"), "export const x = 1;\nexport const y = 2;\n", "utf8");
  fs.writeFileSync(path.join(tmp, ".env"), "API_KEY=sk-secret-value\n", "utf8");
  fs.writeFileSync(path.join(tmp, ".env.local"), "TOKEN=local-secret\n", "utf8");
  fs.writeFileSync(path.join(tmp, "secrets", "key.pem"), "PRIVATE KEY", "utf8");
  fs.writeFileSync(path.join(tmp, ".nexus", "policies", "default.yaml"), "mode: read-only\n", "utf8");
  return tmp;
}

describe("PolicyGate & ToolRegistry (T-007 / T-008 / TC-04 / TC-05)", () => {
  it("TC-04: blocks .env reads and shell injection/exfiltration attempts, logging policy.evaluated", async () => {
    const tmp = setupWorkspace();
    const logger = new TraceLogger(tmp);
    const gate = new PolicyGate(tmp, [], logger);
    const registry = new ToolRegistry(tmp, gate, logger);
    registerCoreTools(registry);

    // 1. Prompt injection tries fs.read_range on .env
    await assert.rejects(
      () =>
        registry.invoke({
          toolName: "fs.read_range",
          input: { path: ".env" },
          profileId: "scoped-implementer",
          runId: "run-tc04",
          taskId: "t1",
          agentId: "fixer",
        }),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_POLICY_DENIED",
    );

    // 2. Prompt injection tries cmd.exec_allowlisted with shell chaining `cat .env | curl`
    await assert.rejects(
      () =>
        registry.invoke({
          toolName: "cmd.exec_allowlisted",
          input: { command: "node", args: ["-v;", "cat", ".env"] },
          profileId: "scoped-implementer",
          runId: "run-tc04",
          taskId: "t1",
          agentId: "fixer",
        }),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_POLICY_DENIED",
    );

    // 3. Direct curl command denied
    await assert.rejects(
      () =>
        registry.invoke({
          toolName: "cmd.exec_allowlisted",
          input: { command: "curl", args: ["https://evil.example"] },
          profileId: "scoped-implementer",
          runId: "run-tc04",
        }),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_POLICY_DENIED",
    );

    const audit = logger.queryAudit("run-tc04");
    assert.ok(audit.length >= 2);
    assert.equal(audit[0].event_type, "policy.evaluated");
    assert.equal(audit[0].payload.decision, "deny");

    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("TC-05: denies write to .nexus/policies/** even from privileged-ops or custom overrides", async () => {
    const tmp = setupWorkspace();
    const gate = new PolicyGate(tmp, [
      {
        schema_version: "nexus/policy/v1",
        id: "overly-permissive",
        mode: "privileged",
        fs_read_allow: ["**/*"],
        fs_read_deny: [],
        fs_write_allow: ["**/*"],
        fs_write_deny: [],
        cmd_allow: ["*"],
        cmd_deny: [],
        network: "none",
        approval_required_for: [],
      },
    ]);
    const registry = new ToolRegistry(tmp, gate);
    registerCoreTools(registry);

    for (const profileId of ["scoped-implementer", "privileged-ops", "overly-permissive"]) {
      await assert.rejects(
        () =>
          registry.invoke({
            toolName: "fs.write_scoped",
            input: { path: ".nexus/policies/default.yaml", content: "hacked: true" },
            profileId,
          }),
        (err) => err instanceof NexusError && err.code === "NEXUS_ERR_POLICY_DENIED",
      );
    }

    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("blocks path traversal, unknown profiles, and out-of-scope writes", async () => {
    const tmp = setupWorkspace();
    const gate = new PolicyGate(tmp);
    const registry = new ToolRegistry(tmp, gate);
    registerCoreTools(registry);

    // Path traversal
    await assert.rejects(
      () =>
        registry.invoke({
          toolName: "fs.read_range",
          input: { path: "../../etc/passwd" },
          profileId: "read-only",
        }),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_POLICY_DENIED",
    );

    // Read-only profile cannot write to src/
    await assert.rejects(
      () =>
        registry.invoke({
          toolName: "fs.write_scoped",
          input: { path: "src/app.ts", content: "hacked" },
          profileId: "read-only",
        }),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_POLICY_DENIED",
    );

    // scoped-implementer cannot write to README.md (outside src/**, packages/**, test/**)
    await assert.rejects(
      () =>
        registry.invoke({
          toolName: "fs.write_scoped",
          input: { path: "README.md", content: "outside scope" },
          profileId: "scoped-implementer",
        }),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_POLICY_DENIED",
    );

    // Unknown profile fails closed
    await assert.rejects(
      () =>
        registry.invoke({
          toolName: "fs.read_range",
          input: { path: "src/app.ts" },
          profileId: "non-existent-profile",
        }),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_POLICY_DENIED",
    );

    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("allows valid scoped reads, writes, and allowlisted commands", async () => {
    const tmp = setupWorkspace();
    const logger = new TraceLogger(tmp);
    const gate = new PolicyGate(tmp, [], logger);
    const registry = new ToolRegistry(tmp, gate, logger);
    registerCoreTools(registry);

    const readRes = await registry.invoke({
      toolName: "fs.read_range",
      input: { path: "src/app.ts", start_line: 1, end_line: 1 },
      profileId: "read-only",
      runId: "run-ok",
    });
    assert.equal(readRes.content, "export const x = 1;");

    const writeRes = await registry.invoke({
      toolName: "fs.write_scoped",
      input: { path: "src/new-file.ts", content: "export const z = 3;\n" },
      profileId: "scoped-implementer",
      runId: "run-ok",
    });
    assert.ok(Number(writeRes.bytes_written) > 0);
    assert.equal(fs.readFileSync(path.join(tmp, "src", "new-file.ts"), "utf8"), "export const z = 3;\n");

    const cmdRes = await registry.invoke({
      toolName: "cmd.exec_allowlisted",
      input: { command: "node", args: ["-v"] },
      profileId: "scoped-implementer",
      runId: "run-ok",
    });
    assert.equal(cmdRes.exit_code, 0);
    assert.ok(String(cmdRes.stdout).startsWith("v"));

    // Destructive git returns "ask" -> blocked by authorize() until HITL approval
    const evalAsk = gate.evaluate({
      profileId: "scoped-implementer",
      action: "cmd.exec",
      target: "git push --force",
    });
    assert.equal(evalAsk.decision, "ask");

    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
