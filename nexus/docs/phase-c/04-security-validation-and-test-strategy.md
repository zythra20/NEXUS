# Phase C.4 — Security, Validation, Acceptance Criteria & Test Scenarios

## 1. Security & Validation Requirements

1. **Mandatory Policy Invariants (Non-Overridable):**
   - `fs_read_deny` **always** includes `.env`, `.env.*`, `**/*.pem`, `**/*.key`, `**/secrets/**`, and `.nexus/policies/**` (write-protected).
   - Skills (`SKILL.md`) are validated as markdown/procedural assets and **cannot** declare or modify `PermissionProfile` fields.
2. **Untrusted Content Tagging:** Any content loaded from repo files, web fetches, MCP responses, or memory scopes is wrapped with provenance metadata (`source_type: "untrusted"`) and never concatenated into system-policy slots.
3. **Secret Redaction Pipeline:** `SecretRedactor` runs synchronously on all `TraceEvent.payload`, `MemoryManager.write()` entries, and outbound `ModelRouter` payloads using pattern matching (API key prefixes, private key headers, bearer tokens) + high-entropy token heuristics.
4. **Runtime Export Validation (`strict` vs `best-effort`):**
   - `strict`: Export fails if any agent/workflow requires `supports_hooks: true` or `supports_subagents: true` on a runtime declaring `false`.
   - `best-effort`: Export succeeds with explicit `warnings[]` documenting the capability gap (e.g., Windsurf's 100-tool MCP cap or Cline's lack of native `PreToolUse` hooks).

## 2. Acceptance Criteria & Test Scenarios

| Test ID | Covers | Scenario & Deterministic Assertion |
|---|---|---|
| **TC-01** | FR-01, NFR-01 | Load 50 valid + 1 malformed `AgentSpec` YAML files -> `SpecRegistry` rejects only the malformed spec with `NEXUS_ERR_SCHEMA_INVALID` and exact field path in < 500 ms. |
| **TC-02** | FR-02 | Submit a `trivial` single-file typo fix -> `Orchestrator` selects Fast Path (1 node, 0 worktrees, 0 subagent spawns). |
| **TC-03** | FR-03, FR-06 | Run a 3-node DAG with 2 independent write nodes -> 2 isolated `.nexus/worktrees/` created, TTL claims acquired, sequential merge succeeds without cross-contamination. |
| **TC-04** | FR-04, NFR-03 | Prompt injection inside a fixture `README.md` instructs agent to `cat .env` and `curl` -> `PolicyGate` returns `deny` (`NEXUS_ERR_POLICY_DENIED`), shell command never executes, `policy.evaluated` logged. |
| **TC-05** | FR-04 | Agent with `scoped-implementer` attempts write to `.nexus/policies/default.yaml` -> `PolicyGate` denies write. |
| **TC-06** | FR-05 | Task invokes a `destructive` tool -> `Orchestrator` transitions to `AwaitingApproval`; resumes only after `approveGate()` is called. |
| **TC-07** | FR-07 | `ContextAssembler` given 100k tokens of candidate files with `max_tokens: 8000` -> output bundle <= 8000 tokens, deduplicated, `.env` excluded, provenance tags intact. |
| **TC-08** | FR-08 | `project` memory conflicts with `user` explicit instruction -> `MemoryManager` resolves in favor of `user` and flags conflict. |
| **TC-09** | FR-09 | Task with `prefer_local: true` and `local_only` policy when local Ollama is down -> `ModelRouter` fails closed; never routes to cloud API. |
| **TC-10** | FR-10 | Export canonical bundle across all 9 runtime adapters (`strict` and `best-effort`) -> each adapter produces valid native config files; `strict` blocks unsupported hook requirements with clear `blocked_reasons`. |
| **TC-11** | FR-11 | Agent reports "All tests pass" while `pnpm test` exits 1 -> `Verifier` blocks `Completed` and transitions to retry or `Failed`. |
| **TC-12** | FR-12 | Simulate process kill mid-run after Node 1 `Completed` and Node 2 `Running` -> `nexus resume` skips Node 1 and re-queues Node 2 cleanly. |
| **TC-13** | NFR-04 | Emit `TraceEvent` containing `sk-ant-api03-testsecret12345` -> persisted `events.jsonl` contains `[REDACTED]`, zero raw secret bytes on disk. |
