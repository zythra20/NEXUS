# NEXUS Roadmap

| Phase | Scope | Status |
|---|---|---|
| **Phase A: Discovery & Research** | Repository inventory, 10-repo Reference Research Matrix, requirements, assumptions, risk register | **Completed** |
| **Phase B: Architecture** | System context, container/data-flow diagrams, domain & agent specs, orchestration, threat model, context/memory, routing, eval/observability, 9-runtime compatibility matrix, ADRs | **Completed** |
| **Phase C: Specification** | Consistency audit, FR/NFRs, canonical TypeScript/Zod schemas, adapter contracts, core module APIs, error/recovery semantics, security & test scenarios (`ADR-007`) | **Completed (Approved)** |
| **Phase D: Implementation Plan** | Package/module dependency graph, M0–M6 roadmap, 26 atomic tasks (`T-001`–`T-026`), `TC-01`–`TC-13` test mapping, CI/CD, security checklist, MVP scope, DoD | **Completed (Approved)** |
| **Phase E — M0 & M1** | Monorepo foundation (`T-001`–`T-002`), `@nexus/core` schemas, `NexusError`, `SpecRegistry`, `SecretRedactor`, `TraceLogger` + `foldRunState` (`T-003`–`T-006`) | **Implemented & Tested (Offline Node 18 ESM; `tsc`/`eslint` pending networked Node 22+)** |
| **Phase E — M2** | `PolicyGate` (`T-007`), `ToolRegistry` + 4 core tools (`fs.read_range`, `fs.write_scoped`, `git.diff`, `cmd.exec_allowlisted`, `T-008`), `TC-04` & `TC-05` | **Implemented & Tested (Offline Node 18 ESM; `tsc`/`eslint` pending networked Node 22+)** |
| **Phase E — M3** | Complexity classifier + `FastPathExecutor` (`T-009`), `TaskNode` FSM + `DagScheduler` + `ClaimLeaseManager` (`T-010`), `WorktreeManager` (`T-011`), `Verifier` + `Orchestrator` + `resumeRun` (`T-012`), `TC-02`, `TC-03`, `TC-06`, `TC-11`, `TC-12` | **Implemented & Tested (Offline Node 18 ESM; `tsc`/`eslint` pending networked Node 22+)** |
| **Phase E — M4** | `ContextAssembler` (`T-013`, `TC-07`), `MemoryManager` (`T-014`, `TC-08`), `ModelRouter` + `@nexus/providers` (`IProviderAdapter`: OpenAI, Anthropic, Google, Ollama, `T-015`, `TC-09`) | **Implemented & Tested (Offline Node 18 ESM; `tsc`/`eslint` pending networked Node 22+)** |
| **Phase E — M5 (MVP)** | Adapter SDK (`T-016`), Standalone/OpenCode/Copilot adapters (`T-017`–`T-019`, `TC-10`), `@nexus/cli` (`T-020`) | **Implemented & Tested (Offline Node 18 ESM; `tsc`/`eslint` pending networked Node 22+)** |
| **Phase E — M6 & Phase F** | Claude Code, Codex, Cursor, Windsurf, Cline, Roo Code adapters (`T-021`–`T-025`, `TC-10`), `nexus-graph` & `nexus-eval` Python sidecars + TS fallback (`T-026`) | **Implemented & Tested (Offline Node 18 ESM + Python 3.11; Node 22+, `tsc`, `eslint`, cross-platform CI pending)** |
