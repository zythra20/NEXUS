import fs from "node:fs";
import path from "node:path";
import { NexusError } from "./errors.js";
import { SecretRedactor } from "./redactor.js";
import type { AgentSpec, MemoryScope } from "./schemas.js";

export const MEMORY_SCOPE_PRECEDENCE: Record<MemoryScope, number> = {
  user: 8,
  org: 7,
  project: 6,
  repo_knowledge: 5,
  agent: 4,
  task: 3,
  session: 2,
  eval_history: 1,
};

export interface MemoryEntryInput {
  key: string;
  value: unknown;
  ttl_ms?: number;
  commit_sha?: string;
  source_type?: "system" | "untrusted";
}

export interface MemoryEntry {
  id: string;
  scope: MemoryScope;
  key: string;
  value: unknown;
  created_at: string;
  expires_at?: string;
  commit_sha?: string;
  source_type: "system" | "untrusted";
  invalidated?: boolean;
  invalidation_reason?: string;
}

export interface MemoryConflict {
  key: string;
  winner_scope: MemoryScope;
  overridden_scopes: MemoryScope[];
}

export interface MemoryReadResult {
  entries: MemoryEntry[];
  conflicts: MemoryConflict[];
}

export class MemoryManager {
  private readonly memoryDir;

  constructor(workspaceRoot: string) {
    this.memoryDir = path.join(path.resolve(workspaceRoot), ".nexus", "memory");
  }

  private getScopeFile(scope: MemoryScope): string {
    return path.join(this.memoryDir, `${scope}.jsonl`);
  }

  write(
    scope: MemoryScope,
    input: MemoryEntryInput,
    agentSpec?: Pick<AgentSpec, "id" | "memory_scope">,
    nowMs = Date.now(),
  ): MemoryEntry {
    if (agentSpec && !agentSpec.memory_scope.write.includes(scope)) {
      throw new NexusError(
        "NEXUS_ERR_POLICY_DENIED",
        `Agent "${agentSpec.id}" is not permitted to write to memory scope "${scope}"`,
      );
    }

    const sanitizedValue = SecretRedactor.redactValue(input.value);
    const entry: MemoryEntry = {
      id: `mem-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
      scope,
      key: input.key,
      value: sanitizedValue,
      created_at: new Date(nowMs).toISOString(),
      expires_at: input.ttl_ms !== undefined ? new Date(nowMs + input.ttl_ms).toISOString() : undefined,
      commit_sha: input.commit_sha,
      source_type: input.source_type ?? "untrusted",
    };

    const filePath = this.getScopeFile(scope);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, "utf8");
    return entry;
  }

  private loadScopeRaw(scope: MemoryScope): MemoryEntry[] {
    const filePath = this.getScopeFile(scope);
    if (!fs.existsSync(filePath)) return [];
    return fs
      .readFileSync(filePath, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as MemoryEntry);
  }

  read(
    scopes: MemoryScope[],
    query?: { key?: string; current_commit_sha?: string },
    agentSpec?: Pick<AgentSpec, "id" | "memory_scope">,
    nowMs = Date.now(),
  ): MemoryReadResult {
    const allowedScopes = agentSpec
      ? scopes.filter((s) => agentSpec.memory_scope.read.includes(s))
      : scopes;

    const activeByKey = new Map<string, MemoryEntry[]>();

    for (const scope of allowedScopes) {
      const raw = this.loadScopeRaw(scope);
      // Keep latest active entry per key within each scope
      const latestInScope = new Map<string, MemoryEntry>();
      for (const entry of raw) {
        if (entry.invalidated) continue;
        if (entry.expires_at && Date.parse(entry.expires_at) <= nowMs) continue;
        if (query?.current_commit_sha && entry.commit_sha && entry.commit_sha !== query.current_commit_sha) {
          continue;
        }
        if (query?.key && entry.key !== query.key) continue;
        latestInScope.set(entry.key, entry);
      }
      for (const [k, entry] of latestInScope.entries()) {
        const list = activeByKey.get(k) ?? [];
        list.push(entry);
        activeByKey.set(k, list);
      }
    }

    const entries: MemoryEntry[] = [];
    const conflicts: MemoryConflict[] = [];

    for (const [key, candidates] of activeByKey.entries()) {
      candidates.sort((a, b) => MEMORY_SCOPE_PRECEDENCE[b.scope] - MEMORY_SCOPE_PRECEDENCE[a.scope]);
      const winner = candidates[0];
      entries.push(winner);
      if (candidates.length > 1) {
        conflicts.push({
          key,
          winner_scope: winner.scope,
          overridden_scopes: candidates.slice(1).map((c) => c.scope),
        });
      }
    }

    return { entries, conflicts };
  }

  invalidate(scope: MemoryScope, reason: string, key?: string): number {
    const filePath = this.getScopeFile(scope);
    if (!fs.existsSync(filePath)) return 0;
    const raw = this.loadScopeRaw(scope);
    let count = 0;
    const updated = raw.map((entry) => {
      if (!entry.invalidated && (!key || entry.key === key)) {
        count += 1;
        return { ...entry, invalidated: true, invalidation_reason: reason };
      }
      return entry;
    });
    fs.writeFileSync(filePath, updated.map((e) => JSON.stringify(e)).join("\n") + (updated.length ? "\n" : ""), "utf8");
    return count;
  }
}
