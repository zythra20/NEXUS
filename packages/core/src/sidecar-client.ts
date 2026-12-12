import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { SecretRedactor } from "./redactor.js";

export interface RankedGraphFile {
  path: string;
  score: number;
  symbols: string[];
}

export interface GraphSidecarResult {
  source: "python-sidecar" | "ts-fallback";
  files_analyzed: number;
  symbols: Array<{ file: string; name: string; kind: string }>;
  edges: Array<{ from: string; to: string }>;
  ranked_files: RankedGraphFile[];
}

export interface EvalScenarioInput {
  id: string;
  expected_status: string;
  actual_status: string;
  baseline_tokens?: number;
  candidate_tokens?: number;
}

export interface EvalSidecarResult {
  source: "python-sidecar" | "ts-fallback";
  total: number;
  passed: number;
  failed: number;
  pass_rate: number;
  token_delta: number;
  scenarios: Array<{
    id: string;
    passed: boolean;
    expected_status: string;
    actual_status: string;
    token_delta: number;
  }>;
}

export interface SidecarClientOptions {
  pythonBin?: string;
  sidecarsDir?: string;
  timeoutMs?: number;
  disablePython?: boolean;
}

export class SidecarClient {
  private readonly pythonBin;
  private readonly sidecarsDir;
  private readonly timeoutMs;
  private readonly disablePython;

  constructor(options: SidecarClientOptions = {}) {
    this.pythonBin = options.pythonBin ?? "python3";
    this.sidecarsDir = options.sidecarsDir ?? path.resolve(process.cwd(), "sidecars", "python");
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.disablePython = Boolean(options.disablePython);
  }

  analyzeGraph(workspaceDir: string, query = ""): GraphSidecarResult {
    const scriptPath = path.join(this.sidecarsDir, "nexus_graph", "cli.py");
    if (!this.disablePython && fs.existsSync(scriptPath)) {
      try {
        const safeQuery = SecretRedactor.redactString(query);
        const stdout = execFileSync(
          this.pythonBin,
          [scriptPath, "--workspace", path.resolve(workspaceDir), "--query", safeQuery],
          { encoding: "utf8", timeout: this.timeoutMs, stdio: ["ignore", "pipe", "pipe"] },
        );
        return JSON.parse(stdout) as GraphSidecarResult;
      } catch {
        // Graceful fallback to native TypeScript scanner
      }
    }
    return this.analyzeGraphFallback(workspaceDir, query);
  }

  evaluateScenarios(scenarios: EvalScenarioInput[]): EvalSidecarResult {
    const scriptPath = path.join(this.sidecarsDir, "nexus_eval", "cli.py");
    if (!this.disablePython && fs.existsSync(scriptPath)) {
      try {
        const sanitized = SecretRedactor.redactValue({ scenarios });
        const stdout = execFileSync(this.pythonBin, [scriptPath], {
          input: JSON.stringify(sanitized),
          encoding: "utf8",
          timeout: this.timeoutMs,
          stdio: ["pipe", "pipe", "pipe"],
        });
        return JSON.parse(stdout) as EvalSidecarResult;
      } catch {
        // Graceful fallback to native TypeScript evaluator
      }
    }
    return this.evaluateScenariosFallback(scenarios);
  }

  private analyzeGraphFallback(workspaceDir: string, query: string): GraphSidecarResult {
    const root = path.resolve(workspaceDir);
    const terms = (query.toLowerCase().match(/[a-z0-9_]+/g) ?? []).filter((t) => t.length > 1);
    const skip = new Set([".git", "node_modules", "dist", ".nexus", "__pycache__", ".venv"]);
    const ranked: RankedGraphFile[] = [];
    let filesAnalyzed = 0;

    const walk = (dir: string): void => {
      if (!fs.existsSync(dir) || filesAnalyzed >= 200) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (!skip.has(entry.name)) walk(path.join(dir, entry.name));
        } else if (/\.(ts|tsx|js|mjs|py)$/i.test(entry.name)) {
          filesAnalyzed += 1;
          const full = path.join(dir, entry.name);
          const rel = path.relative(root, full).replace(/\\/g, "/");
          const lower = rel.toLowerCase();
          let score = 0;
          for (const t of terms) {
            if (lower.includes(t)) score += 3;
          }
          ranked.push({ path: rel, score, symbols: [] });
        }
      }
    };
    walk(root);
    ranked.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return {
      source: "ts-fallback",
      files_analyzed: filesAnalyzed,
      symbols: [],
      edges: [],
      ranked_files: ranked.slice(0, 25),
    };
  }

  private evaluateScenariosFallback(scenarios: EvalScenarioInput[]): EvalSidecarResult {
    let passed = 0;
    let baselineTotal = 0;
    let candidateTotal = 0;
    const results = scenarios.map((sc) => {
      const ok = sc.expected_status === sc.actual_status;
      if (ok) passed += 1;
      const b = sc.baseline_tokens ?? 0;
      const c = sc.candidate_tokens ?? 0;
      baselineTotal += b;
      candidateTotal += c;
      return {
        id: sc.id,
        passed: ok,
        expected_status: sc.expected_status,
        actual_status: sc.actual_status,
        token_delta: c - b,
      };
    });
    const total = scenarios.length;
    return {
      source: "ts-fallback",
      total,
      passed,
      failed: total - passed,
      pass_rate: total > 0 ? Number((passed / total).toFixed(4)) : 1,
      token_delta: candidateTotal - baselineTotal,
      scenarios: results,
    };
  }
}
