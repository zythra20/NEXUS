import { NexusError } from "./errors.js";
import type { PolicyGate } from "./policy-gate.js";
import { validateToolContract } from "./schemas.js";
import type { ToolContract } from "./schemas.js";
import type { TraceLogger } from "./trace-logger.js";

export interface ToolExecutionContext {
  workspaceRoot: string;
  profileId: string;
  policyGate: PolicyGate;
  runId?: string;
  taskId?: string;
  agentId?: string;
}

export type ToolHandler = (
  input: Record<string, unknown>,
  ctx: ToolExecutionContext,
) => Promise<Record<string, unknown>>;

interface RegisteredTool {
  contract: ToolContract;
  handler: ToolHandler;
}

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly policyGate;
  private readonly workspaceRoot;
  private readonly traceLogger;

  constructor(workspaceRoot: string, policyGate: PolicyGate, traceLogger?: TraceLogger) {
    this.workspaceRoot = workspaceRoot;
    this.policyGate = policyGate;
    this.traceLogger = traceLogger;
  }

  register(contract: ToolContract, handler: ToolHandler): void {
    const validated = validateToolContract(contract, contract.name);
    this.tools.set(validated.name, { contract: validated, handler });
  }

  getContract(name: string): ToolContract {
    const entry = this.tools.get(name);
    if (!entry) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `Tool not registered: ${name}`);
    }
    return entry.contract;
  }

  listContracts(): ToolContract[] {
    return Array.from(this.tools.values()).map((t) => t.contract);
  }

  async invoke(params: {
    toolName: string;
    input: Record<string, unknown>;
    profileId: string;
    runId?: string;
    taskId?: string;
    agentId?: string;
  }): Promise<Record<string, unknown>> {
    const entry = this.tools.get(params.toolName);
    if (!entry) {
      throw new NexusError("NEXUS_ERR_NOT_FOUND", `Tool not registered: ${params.toolName}`);
    }

    // Validate required input properties from JSON Schema if present
    const required = Array.isArray(entry.contract.input_schema.required)
      ? (entry.contract.input_schema.required as string[])
      : [];
    for (const key of required) {
      if (!(key in params.input) || params.input[key] === undefined) {
        throw new NexusError(
          "NEXUS_ERR_SCHEMA_INVALID",
          `Tool "${params.toolName}" missing required input: ${key}`,
        );
      }
    }

    const ctx: ToolExecutionContext = {
      workspaceRoot: this.workspaceRoot,
      profileId: params.profileId,
      policyGate: this.policyGate,
      runId: params.runId,
      taskId: params.taskId,
      agentId: params.agentId,
    };

    const start = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new NexusError(
              "NEXUS_ERR_TOOL_TIMEOUT",
              `Tool "${params.toolName}" exceeded ${entry.contract.timeout_ms}ms`,
              { retryable: entry.contract.idempotent },
            ),
          );
        }, entry.contract.timeout_ms);
      });

      const output = await Promise.race([entry.handler(params.input, ctx), timeoutPromise]);

      if (this.traceLogger && params.runId) {
        this.traceLogger.emit({
          event_id: `tool-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          timestamp: new Date().toISOString(),
          run_id: params.runId,
          task_id: params.taskId,
          agent_id: params.agentId,
          event_type: "tool.invoked",
          payload: {
            tool_name: params.toolName,
            duration_ms: Date.now() - start,
            status: "ok",
          },
        });
      }
      return output;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
}
