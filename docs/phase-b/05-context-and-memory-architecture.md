# Phase B.5 — Context Engineering & Scoped Memory Architecture

## 1. Context Engineering Pipeline

Context is treated as a **budgeted, provenance-tracked resource**, never an unbounded dump.

```mermaid
flowchart LR
    Req["Task + AgentSpec"] --> Sel["Context Selector"]
    Sel --> Map["Repo Map / AST Graph (Summary)"]
    Sel --> Spec["Active Spec & Acceptance Criteria"]
    Sel --> Mem["Scoped Memory Slices"]
    Sel --> Files["On-Demand File/Symbol Slices"]
    Map & Spec & Mem & Files --> Filter["Secret & Untrusted-Tag Filter"]
    Filter --> Budget["Token Budgeter & Deduplicator"]
    Budget --> Bundle["Provenance-Tagged Context Bundle"]
```

### Loading Tiers
- **Loaded by Default (Minimal):** Task prompt, Agent `responsibilities`/`non_responsibilities`, active `Policy` summary, high-level repo map (`.nexus/cache/repomap.md` or Graphify summary if enabled).
- **Fetched on Demand:** Specific file ranges, AST call/import paths, active change specs, targeted memory queries.
- **Never Loaded Automatically:** Full repository contents, `.env*`/secret paths, unrelated git history, or entire memory stores.

### Quality Metrics (Tracked in Traces)
- Token utilization vs. budget (`used_tokens / max_tokens`)
- Context hit rate (files cited/edited vs. files loaded)
- Redundancy rate (duplicate chunks removed)
- Retrieval latency (ms)

## 2. Scoped Memory Architecture

Memory is strictly partitioned into 8 scopes. No single flat `MEMORY.md` acts as an unverified authority.

| Scope | Purpose | Storage | Owner | Read / Write | Invalidation / Expiration |
|---|---|---|---|---|---|
| **1. Session** | Active conversation & working scratchpad | In-memory / `.nexus/sessions/` | Orchestrator | Active agents (R/W) | Cleared on session close / TTL |
| **2. Task** | Subtask state, claims, artifacts, blockers | `.nexus/runs/<id>/tasks.jsonl` | Orchestrator | Assigned agent (R/W) | Archived on run completion |
| **3. Agent** | Agent-specific learned heuristics | `.nexus/memory/agents/<id>.jsonl` | Agent maintainer | Owner agent (R/W) | Version-scoped; reviewed before promotion |
| **4. Project** | Architecture decisions, conventions, constitution | `.nexus/memory/project/` (Git-tracked) | Engineering team | All project agents (R), Curator/Human (W) | Invalidated on git commit / ADR supersession |
| **5. User Preferences** | Developer style, formatting, model prefs | `~/.nexus/preferences.yaml` | User | User-scoped agents (R), User (W) | User-controlled deletion |
| **6. Org / Team** | Shared standards, approved registries | Remote/shared git repo (read-only mount) | Org admins | All (R), Admins (W) | Synced per release tag |
| **7. Repo Code Knowledge** | Deterministic AST graph / symbol index | `.nexus/cache/graph.json` | Indexer sidecar | All (R), Indexer (W) | Rebuilt on file hash / git HEAD change |
| **8. Workflow & Eval History** | Run outcomes, pass/fail, latency, cost | `.nexus/evals/history.jsonl` | Eval & Trace engine | Router/Eval (R), Engine (W) | Retention policy (e.g., 90 days) |

### Conflict Resolution & Provenance
- Every memory entry records `source`, `timestamp`, `git_commit`, and `confidence`.
- **Authority Precedence:** `Security Policy > Explicit User Input > Verified Code/Tool Output > Project Specs/ADRs > Inferred Memory`.
- Contradictory memories are flagged to the user/orchestrator rather than silently overwritten.
