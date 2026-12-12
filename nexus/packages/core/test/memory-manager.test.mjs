import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MemoryManager, NexusError } from "../dist/index.js";

describe("MemoryManager (T-014 / TC-08)", () => {
  it("TC-08: resolves project vs user conflict in favor of user and flags conflict", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-mem-"));
    try {
      const mgr = new MemoryManager(tmpDir);
      mgr.write("project", { key: "indent_style", value: "tabs", source_type: "untrusted" });
      mgr.write("user", { key: "indent_style", value: "2-spaces", source_type: "system" });

      const result = mgr.read(["project", "user"], { key: "indent_style" });
      assert.equal(result.entries.length, 1);
      assert.equal(result.entries[0].scope, "user");
      assert.equal(result.entries[0].value, "2-spaces");
      assert.equal(result.conflicts.length, 1);
      assert.equal(result.conflicts[0].winner_scope, "user");
      assert.deepEqual(result.conflicts[0].overridden_scopes, ["project"]);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("redacts secrets on write, expires TTL entries, and enforces scope write permissions", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-mem2-"));
    try {
      const mgr = new MemoryManager(tmpDir);
      const t0 = 1_700_000_000_000;

      const written = mgr.write("session", {
        key: "api_note",
        value: { token: "sk-ant-api03-supersecret999999999" },
        ttl_ms: 5000,
      }, undefined, t0);
      assert.equal(written.value.token, "[REDACTED]");

      // Active before TTL
      assert.equal(mgr.read(["session"], { key: "api_note" }, undefined, t0 + 1000).entries.length, 1);
      // Expired after TTL
      assert.equal(mgr.read(["session"], { key: "api_note" }, undefined, t0 + 6000).entries.length, 0);

      // Agent without write permission to "org" is denied
      assert.throws(
        () =>
          mgr.write(
            "org",
            { key: "rule", value: "x" },
            { id: "coder", memory_scope: { read: ["session"], write: ["session", "task"] } },
          ),
        (err) => err instanceof NexusError && err.code === "NEXUS_ERR_POLICY_DENIED",
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
