# Phase B.8 — Runtime Capability Compatibility Matrix

NEXUS does **not** assume feature parity across runtimes. Each runtime adapter declares its supported capabilities explicitly so the core can degrade gracefully or warn when a workflow requires an unsupported feature (e.g., deterministic `PreToolUse` hooks or native subagent spawning).

## 1. Compatibility Levels

- **Native & Tested:** Implemented in NEXUS and verified by automated contract + integration tests. *(None yet — Phase E not started)*
- **Planned (Adapter):** Adapter design specified; target runtime capabilities verified from official/repo docs.
- **Experimental:** Partial bridge or relies on fragile/undocumented host behavior.
- **Unsupported:** Host cannot support capability; NEXUS emits a warning or blocks in `strict` mode.

## 2. Capability Compatibility Matrix (All Target Runtimes)

| Capability | OpenCode | GitHub Copilot / VS Code | Claude Code | OpenAI Codex | Cursor | Windsurf | Cline | Roo Code | Standalone CLI / API |
|---|---|---|---|---|---|---|---|---|---|
| **NEXUS Status** | Planned (Adapter) | Planned (Adapter) | Planned (Adapter) | Planned (Adapter) | Planned (Adapter) | Planned (Adapter) | Planned (Adapter) | Planned (Adapter) | Planned (Native Core) |
| **Agent / Instruction Format** | `opencode.json`, `.opencode/agent/*.md`, `AGENTS.md` | `.github/copilot-instructions.md`, `.github/instructions/*.instructions.md`, `AGENTS.md` | `CLAUDE.md`, `.claude/agents/*.md`, `.claude/settings.json` | `AGENTS.md`, `~/.codex/config.toml` | `.cursor/rules/*.mdc`, `AGENTS.md` | `.windsurfrules`, `.windsurf/rules/`, `AGENTS.md` | `.clinerules`, extension custom instructions | `.roomodes` (YAML/JSON), `.roo/rules-{slug}/` | `.nexus/agents/*.yaml` (Canonical) |
| **Skills / Workflows** | `.opencode/skills/`, `.agents/skills/` | `.github/skills/` / `.agents/skills/` | `.claude/skills/` | `.codex/` / `.agents/skills/` (`$skill`) | `.cursor/skills/` / `.agents/skills/` | `.windsurf/workflows/` (`/workflow`) | `.clinerules` / Plan & Act | Custom Mode instructions | `.nexus/skills/` (Canonical) |
| **Tool Registration (MCP)** | `opencode.json` (`mcp`) | VS Code MCP config | `.mcp.json` | `config.toml` MCP | `.cursor/mcp.json` | Cascade MCP config (100-tool cap) | `cline_mcp_settings.json` | Roo MCP settings | Native TS ToolRegistry + MCP client |
| **Deterministic Hooks** | Via generated JS plugin (`opencode-yaml-hooks` pattern; no native YAML hooks) | Limited (VS Code tasks / Copilot CLI hooks) | **Native** (`PreToolUse`, `PostToolUse`, `Stop`, `SessionStart`) | Limited / CLI flags | **Native** (`.cursor/hooks.json`: `afterFileEdit`, `afterMCPExecution`) | None natively for Cascade rules | None (relies on UI approval) | None natively | **Native** (In-process `PolicyGate` & lifecycle hooks) |
| **Permission Controls** | Agent/tool grants + OpenCode host prompts | VS Code workspace trust + approval prompts | `allow` / `ask` / `deny` rules + managed settings | Sandbox modes (`read-only`, `workspace-write`) + `--ask-for-approval` | Workspace/tool approval settings | Allowlist MCPs (enterprise) + diff review | Per-file-write & command UI approval | Per-mode tool groups (`read`, `edit`, `command`, `mcp`) | **Native** `PolicyGate` profiles |
| **Subagents & Parallelism** | **Native** (v2 subagent lifecycle + background jobs) | Cloud/local agent delegation | **Native** (Agent tool + subagent isolation) | `multi_agent = true` feature flag | Background/parallel agents | Trajectory-level Cascade (single-thread focus) | Single-agent Plan & Act | Mode switching / Boomerang tasks | **Native** DAG worker pool + git worktrees |
| **HITL Approval** | Host UI / TUI prompts | IDE chat confirmation | `ask` rules + interactive prompt | `--ask-for-approval` | IDE diff/command approval | IDE diff accept/reject | Interactive Plan/Act & tool approval | Mode/tool approval prompts | CLI prompt / API webhook interrupt |
| **Known Limitations & Workarounds** | No declarative YAML hooks -> Adapter generates JS plugin | `.prompt.md` legacy deprecation -> Compile to skills | Compaction can drop early context -> Use `SessionStart` (`compact`) hook | Model/flag names evolve rapidly -> Pin adapter version | Rules (`.mdc`) are advisory -> Enforce hard rules via `hooks.json` | 100-tool MCP cap; Cascade Memories legacy -> Keep MCPs minimal, export to rules | No native subagent DAG -> Run multi-step via NEXUS MCP server | Mode slug coupled to `.roo/rules-{slug}/` -> Adapter manages slug sync | Requires explicit LLM provider keys or local server |

## 3. Future Runtime Plugin Interface

Any new runtime can be added without modifying `nexus-core` by implementing `IRuntimeAdapter`:
- `declareCapabilities(): RuntimeCapabilities`
- `exportSpec(bundle: CanonicalBundle, targetDir: string): ExportResult`
- `invokeTask?(task: TaskSpec, ctx: ContextBundle): AsyncIterable<TraceEvent>` (optional for export-only IDE adapters)
- `validateTarget(targetDir: string): ValidationReport`
