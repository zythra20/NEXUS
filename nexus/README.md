# NEXUS

> **Universal, Modular AI Agent Orchestration and Engineering Framework**

**Status:** Phases A–D (Discovery, Architecture, Specification, Implementation Plan) are complete and awaiting Phase D review before starting Phase E (Implementation). No production code has been written yet.

## Overview

NEXUS is a runtime-neutral, provider-neutral platform for defining, composing, executing, supervising, evaluating, and auditing AI agents and software engineering workflows. Instead of hard-coding a fixed set of agents or tying workflows to a single IDE or CLI harness, NEXUS separates:

- **Canonical Specifications** (agents, tasks, workflows, policies, skills, tools)
- **Orchestration & State Management** (bounded DAG + state machine with checkpoints)
- **Security & Trust Boundaries** (least-privilege profiles, explicit approval gates, untrusted-data isolation)
- **Context & Memory Subsystems** (budgeted context assembly, scoped persistent memory)
- **Runtime & Provider Adapters** (exporting/bridging to OpenCode, GitHub Copilot / VS Code, Claude Code, OpenAI Codex, Cursor, Windsurf, Cline, Roo Code, and Standalone CLI/API)

## Technology Stack (Planned)

- **Core Runtime, CLI, Schemas & Adapters:** TypeScript (Node.js 22+ LTS, `pnpm` workspace monorepo)
- **Optional Sidecars (AST/Graph Context, ML/Evaluations, Data Processing):** Python 3.11+

## Documentation Map

### Phase A — Discovery & Research
- [Repository Inventory & Project State](docs/phase-a/01-repository-inventory.md)
- [Reference Research Matrix (10 Repositories)](docs/phase-a/02-reference-research-matrix.md)
- [Requirements, Assumptions & Risk Register](docs/phase-a/03-requirements-and-risks.md)

### Phase B — Architecture
- [Architecture Overview, Diagrams & Design Review](docs/phase-b/01-architecture-overview.md)
- [Core Domain Model & Agent Specification](docs/phase-b/02-domain-model-and-agent-spec.md)
- [Orchestration & SDLC Workflows](docs/phase-b/03-orchestration-and-workflows.md)
- [Permission, Security & Threat Model](docs/phase-b/04-security-and-threat-model.md)
- [Context Engineering & Scoped Memory](docs/phase-b/05-context-and-memory-architecture.md)
- [Tools, Skills, Connectors & Model Routing](docs/phase-b/06-tools-skills-and-model-routing.md)
- [Evaluation & Observability Architecture](docs/phase-b/07-evaluation-and-observability.md)
- [Runtime Capability Compatibility Matrix](docs/phase-b/08-runtime-compatibility-matrix.md)

### Phase C — Specification
- [Consistency Audit & Functional/Non-Functional Requirements](docs/phase-c/01-consistency-review-and-requirements.md)
- [Canonical Schemas & Adapter Contracts](docs/phase-c/02-schemas-and-contracts.md)
- [Core Modules, APIs, Events & Error Semantics](docs/phase-c/03-core-modules-api-and-error-semantics.md)
- [Security, Validation, Acceptance Criteria & Test Scenarios](docs/phase-c/04-security-validation-and-test-strategy.md)

### Phase D — Implementation Plan
- [Implementation Roadmap, Dependency Graph & MVP Scope](docs/phase-d/01-implementation-roadmap-and-dependencies.md)
- [Milestones & Atomic Task Breakdown](docs/phase-d/02-milestones-and-task-breakdown.md)
- [Testing Strategy, CI/CD, Security Checklist & Risk Plan](docs/phase-d/03-testing-cicd-security-and-risks.md)

### Architecture Decision Records (ADRs)
- [ADR Index](docs/adr/README.md)
- [ADR-001: TypeScript Core with Optional Python Sidecars](docs/adr/ADR-001-typescript-core-python-sidecars.md)
- [ADR-002: Canonical Specifications with Runtime Adapters](docs/adr/ADR-002-canonical-spec-with-runtime-adapters.md)
- [ADR-003: Hybrid DAG and State-Machine Orchestration](docs/adr/ADR-003-hybrid-dag-state-machine-orchestration.md)
- [ADR-004: Least Privilege and Untrusted Data Boundary](docs/adr/ADR-004-least-privilege-and-untrusted-data-boundary.md)
- [ADR-005: AST-Graph Context and Scoped Memory](docs/adr/ADR-005-ast-graph-context-and-scoped-memory.md)
- [ADR-006: Evidence-Gated Completion and Isolated Evaluations](docs/adr/ADR-006-evidence-gated-completion-and-isolated-evals.md)
- [ADR-007: Monorepo Package Layout and Hybrid JSONL + SQLite Persistence](docs/adr/ADR-007-monorepo-layout-and-jsonl-sqlite-persistence.md)
