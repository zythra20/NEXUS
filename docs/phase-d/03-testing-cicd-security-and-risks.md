# Phase D.3 — Testing Strategy, CI/CD, Security Checklist & Risk Plan

## 1. Testing Strategy Mapped to TC-01 through TC-13

| Test ID | Target Milestone | Test Type | Automated Runner & Location |
|---|---|---|---|
| **TC-01** | M1 | Unit + Perf | Vitest: `packages/core/test/spec-registry.test.ts` |
| **TC-02** | M3 | Unit | Vitest: `packages/core/test/complexity-router.test.ts` |
| **TC-03** | M3 | Integration (Git) | Vitest: `packages/core/test/worktree-parallel.test.ts` |
| **TC-04** | M2 | Security | Vitest: `packages/core/test/security-injection.test.ts` |
| **TC-05** | M2 | Security | Vitest: `packages/core/test/policy-immutability.test.ts` |
| **TC-06** | M3 | Integration | Vitest: `packages/core/test/hitl-approval.test.ts` |
| **TC-07** | M4 | Unit | Vitest: `packages/core/test/context-budget.test.ts` |
| **TC-08** | M4 | Unit | Vitest: `packages/core/test/memory-precedence.test.ts` |
| **TC-09** | M4 | Unit (Mocked Provider) | Vitest: `packages/core/test/model-router-privacy.test.ts` |
| **TC-10** | M5 / M6 | Contract | Vitest: `packages/adapters/test/adapter-contracts.test.ts` |
| **TC-11** | M3 | Integration | Vitest: `packages/core/test/verifier-gate.test.ts` |
| **TC-12** | M3 | Crash-Recovery | Vitest: `packages/core/test/checkpoint-resume.test.ts` |
| **TC-13** | M1 | Security | Vitest: `packages/core/test/secret-redactor.test.ts` |

## 2. CI/CD & Repository Automation Plan

GitHub Actions workflows under `.github/workflows/`:
1. **`ci.yml` (Every PR & `main` push):**
   - Matrix: `ubuntu-latest`, `macos-latest`, `windows-latest` on Node.js 22 LTS.
   - Steps: `pnpm install --frozen-lockfile` -> `pnpm lint` -> `pnpm typecheck` -> `pnpm test` -> `pnpm build`.
2. **`security.yml` (Every PR & weekly schedule):**
   - Secret scanning (`gitleaks`), dependency audit (`pnpm audit`), and license compliance check (blocking GPL/incompatible copyleft in `@nexus/core`).
3. **`sidecar-python.yml` (Path-filtered `sidecars/python/**`):**
   - `uv sync` -> `ruff check` -> `pytest` (Python 3.11+).

## 3. Security Implementation Checklist (Mandatory Before M2/M5 Gate)

- [ ] `PolicyGate` defaults to `read-only` when no profile is bound.
- [ ] `.env`, `.env.*`, `**/*.pem`, `**/*.key`, `**/secrets/**`, `.nexus/policies/**` are hard-coded in immutable `fs_read_deny` / `fs_write_deny`.
- [ ] `SKILL.md` parser rejects any embedded permission/policy override fields.
- [ ] `SecretRedactor` runs before every `TraceLogger.emit()`, `MemoryManager.write()`, and outbound `IProviderAdapter.complete()`.
- [ ] All shell tool execution uses `execFile` / argument arrays (never unsanitized `sh -c` string interpolation).
- [ ] `ModelRouter` fails closed on `local_only` tasks when local providers are unhealthy.

## 4. Risk Mitigation & Rollback Strategy

- **Vertical-Slice Tagging:** Each milestone (`M1`–`M6`) is merged via small, revertible PRs with a milestone tag (`v0.1.0-m1`, etc.).
- **Adapter Isolation:** Breaking changes in a third-party IDE format (e.g., Cursor or Windsurf) are isolated to that single adapter module and can be marked `experimental` without blocking `@nexus/core` releases.
- **Worktree Cleanup Guard:** Failed runs preserve `.nexus/worktrees/<id>` for debugging and provide `nexus clean --run <id>` to roll back cleanly without touching `main`.
- **Persistence Forward-Compatibility:** All `events.jsonl` and spec files include `schema_version` so future migrations can upgrade or replay logs safely.
