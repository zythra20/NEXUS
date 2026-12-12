# ADR-004: Least-Privilege PolicyGate and Untrusted Data Boundary

- **Status:** Accepted
- **Date:** 2026-12-12

## Context
Coding agents read untrusted repositories, issues, web pages, and MCP outputs. Relying on system prompts alone to prevent secret exfiltration or destructive commands is vulnerable to prompt injection.

## Decision
1. Enforce all tool/FS/shell/network permissions in a deterministic TypeScript `PolicyGate` outside the LLM.
2. Treat all repo files, web content, MCP responses, and memories as **untrusted data** (never executable policy).
3. Default all agents to `read-only` unless a task explicitly binds a narrower write profile.
4. Keep `.nexus/policies/` immutable to agents.

## Consequences
- **Positive:** Eliminates self-escalation by skills or prompt injection; provides auditable allow/deny/ask decisions.
- **Negative:** When running inside external IDEs that lack `PreToolUse` hooks (e.g., Windsurf/Cline), NEXUS must rely on the host's UI approval prompts and document that limitation honestly.
