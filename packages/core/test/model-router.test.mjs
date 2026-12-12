import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ModelRouter, NexusError, TraceLogger } from "../dist/index.js";

describe("ModelRouter (T-015 / TC-09)", () => {
  it("TC-09: fails closed when local_only is true and local Ollama is down (never routes to cloud)", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-router-"));
    try {
      const traceLogger = new TraceLogger(tmpDir);
      const router = new ModelRouter({ traceLogger });

      router.registerProvider({
        id: "ollama",
        name: "Ollama Local",
        kind: "local",
        tier: "balanced",
        features: ["tool_calling"],
        cost_per_1k_usd: 0,
        healthy: false, // Local down
      });
      router.registerProvider({
        id: "anthropic",
        name: "Anthropic Cloud",
        kind: "cloud",
        tier: "high-reasoning",
        features: ["tool_calling"],
        cost_per_1k_usd: 0.015,
        healthy: true,
      });

      assert.throws(
        () =>
          router.selectModel(
            { tier: "balanced", prefer_local: true, required_features: ["tool_calling"] },
            { local_only: true },
            "run-tc09",
          ),
        (err) =>
          err instanceof NexusError &&
          err.code === "NEXUS_ERR_PROVIDER_RATE_LIMIT" &&
          err.message.includes("local_only"),
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("trips circuit breaker after consecutive failures and falls back to healthy provider", () => {
    const router = new ModelRouter({ failureThreshold: 2, cooldownMs: 10000 });
    router.registerProvider({
      id: "openai",
      name: "OpenAI",
      kind: "cloud",
      tier: "balanced",
      features: ["tool_calling", "structured_output"],
      cost_per_1k_usd: 0.005,
      healthy: true,
    });
    router.registerProvider({
      id: "anthropic",
      name: "Anthropic",
      kind: "cloud",
      tier: "balanced",
      features: ["tool_calling", "structured_output"],
      cost_per_1k_usd: 0.01,
      healthy: true,
    });

    const t0 = 1_700_000_000_000;
    const first = router.selectModel({ tier: "balanced" }, { local_only: false }, undefined, t0);
    assert.equal(first.provider_id, "openai");

    // 2 failures trip circuit breaker for openai
    router.reportOutcome("openai", false, undefined, t0 + 100);
    router.reportOutcome("openai", false, undefined, t0 + 200);
    assert.equal(router.getCircuitState("openai", t0 + 300), "open");

    const fallback = router.selectModel({ tier: "balanced" }, { local_only: false }, undefined, t0 + 300);
    assert.equal(fallback.provider_id, "anthropic");

    // After cooldown, half-open allows retry
    assert.equal(router.getCircuitState("openai", t0 + 11000), "half-open");
  });
});
