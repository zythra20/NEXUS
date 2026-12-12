# Phase B.6 — Tools, Skills, Connectors & Model Routing

## 1. Composable Capability Primitives

| Primitive | Definition | Grants Permissions? | Example |
|---|---|---|---|
| **Tool** | Executable capability with strict Zod/JSON input & output schemas | **No** (checked by `PolicyGate`) | `fs.read_range`, `git.diff`, `test.run` |
| **Skill** | Reusable procedural instructions (`SKILL.md` + optional scripts/refs) | **Never** (prompt-level guidance only) | `tdd-workflow`, `systematic-debugging` |
| **Connector** | Authenticated bridge to external services (GitHub, Jira, DBs) via MCP or SDK | **No** (scoped by `PolicyGate`) | `mcp:github`, `mcp:postgres-ro` |
| **Runtime Adapter** | Translates canonical NEXUS specs/events to/from a target host | N/A (host bridge) | `adapter-claude-code`, `adapter-opencode` |
| **Hook** | Deterministic lifecycle trigger (`pre_tool`, `post_edit`, `pre_complete`) | Enforces policy; cannot escalate | Block `.env` read, run `tsc --noEmit` |
| **Policy** | Declarative allow/deny/approval rules | **Yes (Authoritative)** | `read-only-reviewer` |
| **Template** | Parameterized starter config for agents/workflows | No | `ts-node-service-workflow` |

### Tool Contract Requirements
Every registered tool must declare: `name`, `version`, `input_schema`, `output_schema`, `required_permissions[]`, `side_effects` (`none | local_write | external_write | destructive`), `idempotent` (boolean), `timeout_ms`, `retry_policy`, and `audit_level`.

## 2. Provider-Neutral Model Routing

NEXUS separates **what an agent needs** (`model_hints`) from **which provider/model fulfills it** (`ModelRouter` + `ProviderRegistry`).

```mermaid
flowchart LR
    Hints["Agent ModelHints (tier, vision, structured_output, max_cost)"] --> Router["ModelRouter"]
    Policy["User/Org Policy (allowlist, local_only, budget)"] --> Router
    Health["Provider Health & Circuit Breaker"] --> Router
    Router --> Select["Selected Model + Fallback Chain + Routing Reason"]
    Select --> PA["Provider Adapter (OpenAI, Anthropic, Google, Ollama/Local)"]
```

### Routing Criteria & Safeguards
1. **Capability Matching:** Filter registry by required features (tool calling, structured JSON, vision/PDF, context window).
2. **Privacy & Locality:** Tasks tagged `confidential` or `local_only` **never** fall back to external cloud providers; they fail closed if no local model is healthy.
3. **Resilience:** Per-provider circuit breaker opens after `N` consecutive 429/5xx errors and routes to the next policy-approved fallback.
4. **Explainability:** Every routing decision logs `{ selected_model, reason, estimated_cost, fallback_used }` into the execution trace.
