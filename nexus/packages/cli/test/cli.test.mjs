import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../dist/index.js";

describe("@nexus/cli (T-020 / M6)", () => {
  it("runs init, validate, export (all 9 runtimes), run, status, trace, audit, and resume end-to-end", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-cli-"));
    try {
      const logs = [];
      const errs = [];
      const io = {
        cwd: tmpDir,
        stdout: (m) => logs.push(m),
        stderr: (m) => errs.push(m),
      };

      assert.equal(await runCli(["init"], io), 0);
      assert.ok(fs.existsSync(path.join(tmpDir, ".nexus", "agents", "coder.yaml")));
      assert.ok(fs.existsSync(path.join(tmpDir, ".nexus", "workflows", "default-task.yaml")));

      assert.equal(await runCli(["validate"], io), 0);
      const val = JSON.parse(logs.at(-1));
      assert.equal(val.valid, true);
      assert.equal(val.agents, 1);
      assert.equal(val.workflows, 1);

      assert.equal(await runCli(["export", "--runtime", "all", "--mode", "best-effort"], io), 0);
      assert.ok(fs.existsSync(path.join(tmpDir, "opencode.json")));
      assert.ok(fs.existsSync(path.join(tmpDir, ".github", "copilot-instructions.md")));
      assert.ok(fs.existsSync(path.join(tmpDir, ".nexus", "runtime", "standalone.json")));
      assert.ok(fs.existsSync(path.join(tmpDir, "CLAUDE.md")));
      assert.ok(fs.existsSync(path.join(tmpDir, "AGENTS.md")));
      assert.ok(fs.existsSync(path.join(tmpDir, ".cursor", "rules", "nexus-core.mdc")));
      assert.ok(fs.existsSync(path.join(tmpDir, ".windsurfrules")));
      assert.ok(fs.existsSync(path.join(tmpDir, ".clinerules", "00-nexus-core.md")));
      assert.ok(fs.existsSync(path.join(tmpDir, ".roomodes")));

      assert.equal(await runCli(["run", "--workflow", "default-task", "--run", "cli-run-1"], io), 0);
      const runRes = JSON.parse(logs.at(-1));
      assert.equal(runRes.status, "Completed");

      assert.equal(await runCli(["status", "--run", "cli-run-1"], io), 0);
      const statusRes = JSON.parse(logs.at(-1));
      assert.equal(statusRes.status, "Completed");

      assert.equal(await runCli(["trace", "--run", "cli-run-1"], io), 0);
      const traceRes = JSON.parse(logs.at(-1));
      assert.ok(Array.isArray(traceRes) && traceRes.length > 0);

      assert.equal(await runCli(["audit", "--run", "cli-run-1"], io), 0);
      assert.equal(await runCli(["resume", "--run", "cli-run-1", "--workflow", "default-task"], io), 0);
      assert.equal(errs.length, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
