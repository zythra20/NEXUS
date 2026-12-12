export type NexusErrorCode =
  | "NEXUS_ERR_SCHEMA_INVALID"
  | "NEXUS_ERR_POLICY_DENIED"
  | "NEXUS_ERR_APPROVAL_TIMEOUT"
  | "NEXUS_ERR_PROVIDER_RATE_LIMIT"
  | "NEXUS_ERR_TOOL_TIMEOUT"
  | "NEXUS_ERR_VERIFICATION_FAILED"
  | "NEXUS_ERR_WORKTREE_CONFLICT"
  | "NEXUS_ERR_ADAPTER_CAPABILITY"
  | "NEXUS_ERR_NOT_FOUND"
  | "NEXUS_ERR_PERSISTENCE";

export interface ValidationIssue {
  path: string;
  message: string;
}

export class NexusError extends Error {
  readonly code;
  readonly retryable;
  readonly details;

  constructor(
    code: NexusErrorCode,
    message: string,
    options?: { retryable?: boolean; details?: Record<string, unknown>; cause?: unknown },
  ) {
    super(message);
    this.name = "NexusError";
    this.code = code;
    this.retryable = Boolean(options?.retryable);
    this.details = options?.details ?? {};
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}
