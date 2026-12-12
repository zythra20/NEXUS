import fs from "node:fs";
import path from "node:path";
import {
  AdapterRegistry,
  ClaudeCodeAdapter,
  ClineAdapter,
  CodexAdapter,
  CopilotVSCodeAdapter,
  CursorAdapter,
  OpenCodeAdapter,
  RooCodeAdapter,
  StandaloneAdapter,
  WindsurfAdapter,
} from "@nexus/adapters";
import type { ExportMode } from "@nexus/adapters";
import {
  NexusError,
  Orchestrator,
  PolicyGate,
  SpecRegistry,
  ToolRegistry,
  TraceLogger,
  registerCoreTools,
} from "@nexus/core";

export interface CliIO {
  cwd?: string;
  stdout?: (msg: string) => void;
  stderr?: (msg: string) => void;
}

const ALL_RUNTIMES = [
  "standalone",
  "opencode",
  "copilot-vscode",
  "claude-code",
  "codex",
  "cursor",
  "windsurf",
  "cline",
  "roo-code",
];

function parseFlags(args: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

const STARTER_AGENT_YAML = `schema_version: nexus/agent/v1
id: coder
name: Coder
version: 1.0.0
description: Scoped software engineering agent
category: engineering
responsibilities:
  - Implement scoped changes
  - Run deterministic verification
non_responsibilities:
  - Modify security policies
input_contract:
  required:
    - task
output_contract:
  format: markdown
context:
  required:
    - src/**
  max_tokens: 8000
capabilities:
  tools:
    - fs.read_range
    - fs.write_scoped
    - git.diff
    - cmd.exec_allowlisted
  skills: []
model_hints:
  tier: balanced
permission_profile: scoped-implementer
memory_scope:
  read:
    - session
    - project
  write:
    - session
delegation:
  can_delegate: false
  allowed_targets: []
execution:
  timeout_seconds: 120
  max_retries: 1
  retry_backoff: fixed
verification:
  required_checks: []
`;

const STARTER_WORKFLOW_YAML = `schema_version: nexus/workflow/v1
id: default-task
version: 1.0.0
trigger: manual
complexity_threshold: standard
concurrency_limit: 1
approval_gates: []
nodes:
  - id: step-1
    title: Execute primary task
    complexity: standard
    risk: low
    depends_on: []
    assigned_agent: coder
    input: {}
    acceptance_criteria:
      - Task completed
    verifiers: []
    isolation: none
    timeout_s: 60
    max_retries: 0
`;

export async function runCli(argv: string[], io?: CliIO): Promise<number> {
  const cwd = path.resolve(io?.cwd ?? process.cwd());
  const out = io?.stdout ?? ((s: string) => console.log(s));
  const errOut = io?.stderr ?? ((s: string) => console.error(s));

  const cmd = argv[0];
  const flags = parseFlags(argv.slice(1));

  try {
    if (!cmd || cmd === "--help" || cmd === "-h") {
      out("Usage: nexus <init|validate|export|run|resume|status|trace|audit> [options]");
      return 0;
    }

    if (cmd === "init") {
      const dirs = [
        ".nexus/agents",
        ".nexus/workflows",
        ".nexus/policies",
        ".nexus/skills",
        ".nexus/custom/agents",
      ];
      for (const d of dirs) {
        fs.mkdirSync(path.join(cwd, d), { recursive: true });
      }
      const agentPath = path.join(cwd, ".nexus", "agents", "coder.yaml");
      if (!fs.existsSync(agentPath)) {
        fs.writeFileSync(agentPath, STARTER_AGENT_YAML, "utf8");
      }
      const wfPath = path.join(cwd, ".nexus", "workflows", "default-task.yaml");
      if (!fs.existsSync(wfPath)) {
        fs.writeFileSync(wfPath, STARTER_WORKFLOW_YAML, "utf8");
      }
      out(`Initialized NEXUS workspace at ${cwd}/.nexus`);
      return 0;
    }

    if (cmd === "validate") {
      const registry = new SpecRegistry();
      registry.loadWorkspace(cwd);
      out(
        JSON.stringify({
          valid: true,
          agents: registry.listAgents().length,
          workflows: registry.listWorkflows().length,
          policies: registry.listPolicies().length,
          skills: registry.listSkills().length,
        }),
      );
      return 0;
    }

    if (cmd === "export") {
      const specReg = new SpecRegistry();
      specReg.loadWorkspace(cwd);
      const adapters = new AdapterRegistry();
      adapters.register(new StandaloneAdapter());
      adapters.register(new OpenCodeAdapter());
      adapters.register(new CopilotVSCodeAdapter());
      adapters.register(new ClaudeCodeAdapter());
      adapters.register(new CodexAdapter());
      adapters.register(new CursorAdapter());
      adapters.register(new WindsurfAdapter());
      adapters.register(new ClineAdapter());
      adapters.register(new RooCodeAdapter());

      const runtime = String(flags.runtime ?? "standalone");
      const mode = (flags.mode === "strict" ? "strict" : "best-effort") as ExportMode;
      const outDir = path.resolve(cwd, String(flags.out ?? "."));

      const bundle = {
        agents: specReg.listAgents(),
        workflows: specReg.listWorkflows(),
        policies: specReg.listPolicies(),
        skills: specReg.listSkills(),
        requires_hooks: Boolean(flags["require-hooks"]),
      };

      const targets = runtime === "all" ? ALL_RUNTIMES : [runtime];
      const results = [];
      for (const t of targets) {
        results.push(await adapters.exportTo(t, bundle, outDir, mode));
      }
      out(JSON.stringify({ exported: results }, null, 2));
      return 0;
    }

    if (cmd === "run") {
      const specReg = new SpecRegistry();
      specReg.loadWorkspace(cwd);
      const traceLogger = new TraceLogger(cwd);
      const policyGate = new PolicyGate(cwd, specReg.listPolicies(), traceLogger);
      const registry = new ToolRegistry(cwd, policyGate, traceLogger);
      registerCoreTools(registry);

      const orch = new Orchestrator({
        workspaceRoot: cwd,
        specRegistry: specReg,
        policyGate,
        toolRegistry: registry,
        traceLogger,
        executor: async (node) => ({ executed: node.id }),
      });

      const runId = typeof flags.run === "string" ? flags.run : undefined;
      if (typeof flags.workflow === "string") {
        const wf = specReg.getWorkflow(flags.workflow);
        const summary = await orch.startRun({ runId, workflow: wf });
        out(JSON.stringify(summary));
        return summary.status === "Failed" ? 1 : 0;
      }

      const prompt = String(flags.prompt ?? "Run task");
      const summary = await orch.startRun({
        runId,
        prompt,
        targetFiles: typeof flags.file === "string" ? [flags.file] : [],
        actions: [],
      });
      out(JSON.stringify(summary));
      return 0;
    }

    if (cmd === "resume") {
      const runId = String(flags.run ?? "");
      const wfId = String(flags.workflow ?? "default-task");
      if (!runId) {
        throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", "Missing --run <run-id>");
      }
      const specReg = new SpecRegistry();
      specReg.loadWorkspace(cwd);
      const wf = specReg.getWorkflow(wfId);
      const traceLogger = new TraceLogger(cwd);
      const policyGate = new PolicyGate(cwd, specReg.listPolicies(), traceLogger);
      const registry = new ToolRegistry(cwd, policyGate, traceLogger);
      registerCoreTools(registry);

      const orch = new Orchestrator({
        workspaceRoot: cwd,
        specRegistry: specReg,
        policyGate,
        toolRegistry: registry,
        traceLogger,
        executor: async (node) => ({ resumed: node.id }),
      });
      const summary = await orch.resumeRun(runId, wf);
      out(JSON.stringify(summary));
      return summary.status === "Failed" ? 1 : 0;
    }

    if (cmd === "status") {
      const runId = String(flags.run ?? "");
      if (!runId) {
        throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", "Missing --run <run-id>");
      }
      const traceLogger = new TraceLogger(cwd);
      const folded = traceLogger.foldRunState(runId);
      out(
        JSON.stringify({
          run_id: folded.run_id,
          status: folded.status,
          event_count: folded.event_count,
          tasks: Array.from(folded.tasks.values()),
        }),
      );
      return 0;
    }

    if (cmd === "trace") {
      const runId = String(flags.run ?? "");
      if (!runId) {
        throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", "Missing --run <run-id>");
      }
      const traceLogger = new TraceLogger(cwd);
      out(JSON.stringify(traceLogger.readRun(runId)));
      return 0;
    }

    if (cmd === "audit") {
      const runId = String(flags.run ?? "");
      if (!runId) {
        throw new NexusError("NEXUS_ERR_SCHEMA_INVALID", "Missing --run <run-id>");
      }
      const traceLogger = new TraceLogger(cwd);
      out(JSON.stringify(traceLogger.queryAudit(runId)));
      return 0;
    }

    errOut(`Unknown command: ${cmd}`);
    return 1;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    errOut(msg);
    return 1;
  }
}
