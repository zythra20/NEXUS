# Phase B.7 — Evaluation & Observability Architecture

## 1. Ten-Level Evaluation Architecture

NEXUS embeds verification and evaluation from schemas up to end-to-end tasks:

1. **Schema & Config Validation:** Static Zod/JSON Schema checks on all agents, workflows, policies, and skills.
2. **Core Unit Tests:** Deterministic Vitest/Node tests for DAG scheduling, `PolicyGate`, context budgeting, and trace serialization.
3. **Adapter Contract Tests:** Verify each runtime adapter produces valid native config files (`.claude/`, `.cursor/`, `.opencode/`, etc.) from canonical specs.
4. **Tool Integration Tests:** Verify tool I/O contracts, timeouts, error normalization, and secret redaction.
5. **Agent Capability Tests:** Single-agent behavioral tests with fixture repos.
6. **Workflow Scenario Tests:** Multi-step handoff, worktree isolation, and checkpoint/resume tests.
7. **Security & Permission Tests:** Adversarial prompt-injection, `.env` exfiltration, and policy-escalation tests.
8. **Regression Suites:** Golden-task suites pinned to repo releases.
9. **Model/Provider Comparison:** A/B benchmarks across models tracking pass rate, token cost, and latency.
10. **End-to-End Isolated Harness Evals (Python Sidecar):** Inspired by `agent-skill-eval`, executes real CLI harnesses inside isolated containers/worktrees with `with_capability` vs `without_capability` baselines and deterministic-first grading.

### Release Gate
No capability may be marked `Stable` until Levels 1–4 and 7 pass in CI, and known limitations are documented.

## 2. Observability & Trace Model

Every workflow run writes an append-only, secret-redacted JSONL event stream to `.nexus/runs/<run-id>/events.jsonl`:

- **Core Fields:** `timestamp`, `run_id`, `task_id`, `workflow_id`, `agent_id`, `agent_version`, `event_type`, `model_selected`, `routing_reason`, `context_refs[]`, `tool_name`, `policy_decision` (`allow | deny | ask`), `approval_actor`, `duration_ms`, `tokens_in`, `tokens_out`, `cost_usd`, `verification_result`, `error`.
- **Built-in Views (Planned CLI):**
  - `nexus status <run-id>`: Current DAG state, active tasks, blockers.
  - `nexus trace <run-id>`: Chronological timeline of agent/tool/policy decisions.
  - `nexus audit <run-id>`: Permission denials, human approvals, and verification evidence.
- **Privacy & Retention:** Secrets are redacted before disk write; configurable retention window (default 30 days for traces, 90 days for eval summaries).
