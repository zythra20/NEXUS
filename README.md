<div align="center">

<img src="assets/nexus-hero.svg" alt="NEXUS — Universal AI Agent Orchestration Framework" width="100%">

**Runtime-neutral · Provider-neutral · Modular**

[Architecture](docs/phase-b/01-architecture-overview.md) ·
[Roadmap](ROADMAP.md) ·
[Documentation](docs/) ·
[License](LICENSE)

</div>

---

## What is NEXUS?

NEXUS is a modular framework for defining, validating, orchestrating, and auditing AI-agent workflows across multiple development environments.

It separates canonical agent and workflow specifications from runtime-specific exports, so project definitions are not tied to one coding assistant or IDE.

## Core capabilities

| Area | What it provides |
|---|---|
| Canonical specifications | Validated agent, workflow, task, tool, and permission contracts |
| Orchestration | DAG scheduling, task state transitions, approval gates, and run recovery |
| Security | Permission profiles, scoped file operations, policy checks, and secret redaction |
| Tools | A registry and policy-gated core tools |
| Traceability | Append-only JSONL events, audit queries, and run-state reconstruction |
| Runtime adapters | Export support for 9 runtimes |
| CLI | Workspace initialization, validation, export, run/resume, status, trace, and audit commands |
| Python sidecars | Optional AST/import graph analysis and deterministic evaluation utilities |

## Supported runtimes

NEXUS currently includes adapter implementations for:

- OpenCode
- GitHub Copilot / VS Code
- Claude Code
- OpenAI Codex
- Cursor
- Windsurf
- Cline
- Roo Code
- Standalone

Adapter export capability is not the same as a fully native execution integration. Runtime-specific behavior and capability differences are documented in the compatibility matrix.

## Architecture at a glance

```mermaid
flowchart LR
    A[Runtime / IDE] --> B[ NEXUS Adapters ]
    B --> C[Canonical NEXUS Core]
    C --> D[Policy Gate]
    C --> E[Orchestrator]
    C --> F[Tool Registry]
    C --> G[Trace & Persistence]
    E --> H[Workflow DAG]
    C -. optional .-> I[Python Sidecars]
```

The TypeScript monorepo contains:

- `packages/core` — schemas, validation, policy enforcement, orchestration, tools, traces, and sidecar client.
- `packages/adapters` — runtime capability contracts and export adapters.
- `packages/providers` — provider abstractions.
- `packages/cli` — command-line interface.
- `sidecars/python` — optional Python graph and evaluation utilities.

## Requirements

- Node.js 22 or newer
- pnpm (workspace package manager)
- Python 3.11+ only for optional Python sidecars

## Installation

```bash
git clone https://github.com/zythra20/NEXUS.git
cd NEXUS
pnpm install
```

## Development checks

The repository defines these root scripts:

```bash
pnpm build
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
```

The project has reported **35 passing tests across 15 suites** in its offline Node.js 18 test environment. This is an implementation checkpoint, not a claim that the full supported toolchain has passed.

**Verification status:** Node.js 22+, official TypeScript type-checking, pnpm workspace validation, lint/format checks, and Windows/macOS CI still require verification in a supported networked environment. NEXUS should not yet be considered production-ready.

## CLI

The CLI exposes the following command groups:

```text
nexus init
nexus validate
nexus export
nexus run
nexus resume
nexus status
nexus trace
nexus audit
```

For command-specific options, use:

```bash
nexus --help
```

`init`, `validate`, and `export` provide workspace setup, specification validation, and runtime export workflows. The current `run` and `resume` paths still contain placeholder executor behavior; they are not yet a complete autonomous agent execution engine.

## Documentation

- [Phase A — Discovery & Research](docs/phase-a/)
- [Phase B — Architecture](docs/phase-b/)
- [Phase C — Specification](docs/phase-c/)
- [Phase D — Implementation Plan](docs/phase-d/)
- [Architecture Decision Records](docs/adr/)
- [Implementation Roadmap](ROADMAP.md)
- [Python Sidecars](sidecars/python/README.md)

## Project status

The implementation roadmap M0–M6 has been completed according to the project progress reports. The project is currently in the **verification and stabilization** stage.

Completed implementation does not imply production readiness. See the verification status above and the [roadmap](ROADMAP.md) for remaining work.

## License

NEXUS is released under the [MIT License](LICENSE).
