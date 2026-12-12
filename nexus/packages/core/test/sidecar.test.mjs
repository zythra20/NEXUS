import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SidecarClient } from "../dist/index.js";

describe("SidecarClient (T-026 Python Sidecars & TS Graceful Fallback)", () => {
  it("invokes nexus-graph and nexus-eval Python sidecars and falls back gracefully when disabled", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-sidecar-"));
    try {
      fs.writeFileSync(
        path.join(tmpDir, "sample.py"),
        "def authenticate_user(token):\n    return True\n",
        "utf8",
      );
      fs.writeFileSync(
        path.join(tmpDir, "router.ts"),
        "export function routeRequest() { return 200; }\n",
        "utf8",
      );

      const sidecarsDir = path.resolve(process.cwd(), "sidecars", "python");
      const pyClient = new SidecarClient({ sidecarsDir });

      const graphRes = pyClient.analyzeGraph(tmpDir, "authenticate_user");
      assert.equal(graphRes.source, "python-sidecar");
      assert.equal(graphRes.files_analyzed, 2);
      assert.equal(graphRes.ranked_files[0].path, "sample.py");
      assert.ok(graphRes.symbols.some((s) => s.name === "authenticate_user"));

      const evalRes = pyClient.evaluateScenarios([
        {
          id: "sc-1",
          expected_status: "Completed",
          actual_status: "Completed",
          baseline_tokens: 1000,
          candidate_tokens: 750,
        },
        {
          id: "sc-2",
          expected_status: "Completed",
          actual_status: "Failed",
          baseline_tokens: 500,
          candidate_tokens: 500,
        },
      ]);
      assert.equal(evalRes.source, "python-sidecar");
      assert.equal(evalRes.total, 2);
      assert.equal(evalRes.passed, 1);
      assert.equal(evalRes.token_delta, -250);

      // Graceful TS fallback when Python is disabled or unavailable
      const fallbackClient = new SidecarClient({ sidecarsDir, disablePython: true });
      const fbGraph = fallbackClient.analyzeGraph(tmpDir, "router");
      assert.equal(fbGraph.source, "ts-fallback");
      assert.equal(fbGraph.ranked_files[0].path, "router.ts");

      const fbEval = fallbackClient.evaluateScenarios([
        { id: "sc-1", expected_status: "Completed", actual_status: "Completed" },
      ]);
      assert.equal(fbEval.source, "ts-fallback");
      assert.equal(fbEval.pass_rate, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
