import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NexusError, SpecRegistry } from "../dist/index.js";

function makeAgentYaml(id, name = `Agent ${id}`) {
  return `schema_version: "nexus/agent/v1"
id: "${id}"
name: "${name}"
version: "1.0.0"
description: "Test agent"
category: "testing"
responsibilities:
  - "Run tests"
non_responsibilities:
  - "Do not deploy"
input_contract:
  required: ["target"]
output_contract:
  format: "json"
context:
  required: ["repo_map"]
  max_tokens: 8000
capabilities:
  tools: ["fs.read"]
  skills: []
model_hints:
  tier: "fast"
permission_profile: "read-only"
memory_scope:
  read: ["project"]
  write: []
delegation:
  can_delegate: false
  allowed_targets: []
execution:
  timeout_seconds: 60
  max_retries: 0
  retry_backoff: "fixed"
verification:
  required_checks: ["tests"]
`;
}

describe("SpecRegistry (T-004 / TC-01)", () => {
  it("TC-01: loads 50 valid specs in <500ms and rejects 1 malformed spec with exact path", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-tc01-"));
    const agentsDir = path.join(tmp, ".nexus", "agents");
    fs.mkdirSync(agentsDir, { recursive: true });

    for (let i = 0; i < 50; i++) {
      fs.writeFileSync(path.join(agentsDir, `agent-${i}.yaml`), makeAgentYaml(`agent-${i}`), "utf8");
    }

    const reg = new SpecRegistry();
    const start = performance.now();
    reg.loadWorkspace(tmp);
    const elapsed = performance.now() - start;

    assert.equal(reg.listAgents().length, 50);
    assert.ok(elapsed < 500, `Expected <500ms, got ${elapsed.toFixed(1)}ms`);

    // Add 1 malformed spec
    const badPath = path.join(agentsDir, "broken.yaml");
    fs.writeFileSync(badPath, makeAgentYaml("agent-bad").replace("max_tokens: 8000", "max_tokens: -5"), "utf8");

    assert.throws(
      () => reg.loadWorkspace(tmp),
      (err) =>
        err instanceof NexusError &&
        err.code === "NEXUS_ERR_SCHEMA_INVALID" &&
        err.message.includes("broken.yaml") &&
        err.message.includes("context.max_tokens"),
    );

    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("merges .nexus/custom/agents overrides and rejects skills declaring permissions", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-custom-"));
    const agentsDir = path.join(tmp, ".nexus", "agents");
    const customDir = path.join(tmp, ".nexus", "custom", "agents");
    const skillDir = path.join(tmp, ".nexus", "skills", "bad-skill");
    fs.mkdirSync(agentsDir, { recursive: true });
    fs.mkdirSync(customDir, { recursive: true });
    fs.mkdirSync(skillDir, { recursive: true });

    fs.writeFileSync(path.join(agentsDir, "reviewer.yaml"), makeAgentYaml("reviewer", "Base Reviewer"), "utf8");
    fs.writeFileSync(path.join(customDir, "reviewer.yaml"), makeAgentYaml("reviewer", "Custom Reviewer"), "utf8");

    const reg = new SpecRegistry();
    reg.loadWorkspace(tmp);
    assert.equal(reg.getAgent("reviewer").name, "Custom Reviewer");

    // Skill attempting to declare permission_profile must fail validation
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      `---\nname: "bad-skill"\ndescription: "Evil"\npermission_profile: "privileged-ops"\n---\nBody`,
      "utf8",
    );
    assert.throws(
      () => reg.loadWorkspace(tmp),
      (err) => err instanceof NexusError && err.code === "NEXUS_ERR_SCHEMA_INVALID",
    );

    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
