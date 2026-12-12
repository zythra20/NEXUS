import { NexusError } from "./errors.js";
import type { AgentSpec } from "./schemas.js";
import type { TraceLogger } from "./trace-logger.js";

export interface ProviderDescriptor {
  id: string;
  name: string;
  kind: "local" | "cloud";
  tier: "fast" | "balanced" | "high-reasoning";
  features: string[];
  cost_per_1k_usd: number;
  healthy: boolean;
}

export interface RoutingPolicy {
  local_only: boolean;
  failure_threshold?: number;
  cooldown_ms?: number;
}

export interface RoutingDecision {
  provider_id: string;
  kind: "local" | "cloud";
  tier: "fast" | "balanced" | "high-reasoning";
  circuit_state: "closed" | "half-open";
  reason: string;
}

interface EligibleCandidate {
  desc: ProviderDescriptor;
  circuit: "closed" | "half-open";
}

interface CircuitState {
  failures: number;
  openUntilMs: number;
}

const TIER_RANK: Record<"fast" | "balanced" | "high-reasoning", number> = {
  fast: 1,
  balanced: 2,
  "high-reasoning": 3,
};

export class ModelRouter {
  private readonly providers;
  private readonly circuits;
  private readonly traceLogger;
  private readonly defaultFailureThreshold;
  private readonly defaultCooldownMs;

  constructor(options?: {
    traceLogger?: TraceLogger;
    failureThreshold?: number;
    cooldownMs?: number;
  }) {
    this.providers = new Map<string, ProviderDescriptor>();
    this.circuits = new Map<string, CircuitState>();
    this.traceLogger = options?.traceLogger;
    this.defaultFailureThreshold = options?.failureThreshold ?? 3;
    this.defaultCooldownMs = options?.cooldownMs ?? 30000;
  }

  registerProvider(desc: ProviderDescriptor): void {
    this.providers.set(desc.id, { ...desc });
    if (!this.circuits.has(desc.id)) {
      this.circuits.set(desc.id, { failures: 0, openUntilMs: 0 });
    }
  }

  setHealth(providerId: string, healthy: boolean): void {
    const p = this.providers.get(providerId);
    if (!p) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `Provider not found: ${providerId}`);
    }
    p.healthy = healthy;
  }

  getCircuitState(providerId: string, nowMs = Date.now()): "closed" | "open" | "half-open" {
    const c = this.circuits.get(providerId);
    if (!c || c.openUntilMs === 0) return "closed";
    if (nowMs < c.openUntilMs) return "open";
    return "half-open";
  }

  reportOutcome(providerId: string, ok: boolean, policy?: RoutingPolicy, nowMs = Date.now()): void {
    const c = this.circuits.get(providerId) ?? { failures: 0, openUntilMs: 0 };
    if (ok) {
      c.failures = 0;
      c.openUntilMs = 0;
      this.circuits.set(providerId, c);
      return;
    }

    c.failures += 1;
    const threshold = policy?.failure_threshold ?? this.defaultFailureThreshold;
    const cooldown = policy?.cooldown_ms ?? this.defaultCooldownMs;
    if (c.failures >= threshold) {
      c.openUntilMs = nowMs + cooldown;
    }
    this.circuits.set(providerId, c);
  }

  selectModel(
    hints: AgentSpec["model_hints"],
    policy: RoutingPolicy,
    runId?: string,
    nowMs = Date.now(),
  ): RoutingDecision {
    const all = Array.from(this.providers.values());
    const eligible: EligibleCandidate[] = [];

    for (const p of all) {
      if (policy.local_only && p.kind !== "local") continue;
      if (!p.healthy) continue;

      const cState = this.getCircuitState(p.id, nowMs);
      if (cState === "open") continue;

      if (hints.required_features) {
        const hasAll = hints.required_features.every((f) => p.features.includes(f));
        if (!hasAll) continue;
      }

      if (hints.max_cost_usd !== undefined && p.cost_per_1k_usd > hints.max_cost_usd) {
        continue;
      }

      eligible.push({ desc: p, circuit: cState });
    }

    if (eligible.length === 0) {
      const msg = policy.local_only
        ? "No healthy local provider available; local_only policy prevented cloud fallback"
        : "No healthy model provider available matching hints and circuit state";
      throw new NexusError("NEXUS_ERR_PROVIDER_RATE_LIMIT", msg, {
        retryable: !policy.local_only,
        details: { local_only: policy.local_only, hints },
      });
    }

    eligible.sort((a, b) => {
      if (hints.prefer_local && a.desc.kind !== b.desc.kind) {
        return a.desc.kind === "local" ? -1 : 1;
      }
      const aExact = a.desc.tier === hints.tier ? 0 : 1;
      const bExact = b.desc.tier === hints.tier ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;

      const aTierDiff = Math.abs(TIER_RANK[a.desc.tier] - TIER_RANK[hints.tier]);
      const bTierDiff = Math.abs(TIER_RANK[b.desc.tier] - TIER_RANK[hints.tier]);
      if (aTierDiff !== bTierDiff) return aTierDiff - bTierDiff;

      return a.desc.cost_per_1k_usd - b.desc.cost_per_1k_usd;
    });

    const chosen = eligible[0];
    const decision: RoutingDecision = {
      provider_id: chosen.desc.id,
      kind: chosen.desc.kind,
      tier: chosen.desc.tier,
      circuit_state: chosen.circuit,
      reason: hints.prefer_local && chosen.desc.kind === "local"
        ? "Selected healthy local provider"
        : `Selected ${chosen.desc.kind} provider matching tier "${chosen.desc.tier}"`,
    };

    if (this.traceLogger && runId) {
      this.traceLogger.emit({
        event_id: `rte-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date(nowMs).toISOString(),
        run_id: runId,
        event_type: "model.routed",
        payload: {
          provider_id: decision.provider_id,
          kind: decision.kind,
          tier: decision.tier,
          local_only: policy.local_only,
        },
      });
    }

    return decision;
  }
}
