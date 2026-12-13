/**
 * Shared result envelope and error codes for every tool call.
 *
 * Every tool handler resolves to a `ToolResult` — never throws for expected
 * failures. Unexpected exceptions are converted to `INTERNAL_ERROR` by the
 * registry wrapper.
 */

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'BINARY_NOT_FOUND'
  | 'COMMAND_FAILED'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFIG_MISSING'
  | 'DRY_RUN'
  | 'UNSUPPORTED'
  | 'INTERNAL_ERROR';

export interface ToolError {
  code: ErrorCode;
  message: string;
  /** Actionable remediation hint, e.g. "install trivy". */
  hint?: string;
  /** Structured details (never contains secrets). */
  details?: unknown;
}

export interface ToolMeta {
  tool: string;
  durationMs: number;
  /** True when the tool only simulated the action. */
  dryRun?: boolean;
  ts: string;
}

export interface ToolResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: ToolError;
  meta: ToolMeta;
}

export function ok<T>(
  tool: string,
  data: T,
  extra: { durationMs: number; dryRun?: boolean } = { durationMs: 0 },
): ToolResult<T> {
  return {
    ok: true,
    data,
    meta: {
      tool,
      durationMs: extra.durationMs,
      ...(extra.dryRun === undefined ? {} : { dryRun: extra.dryRun }),
      ts: new Date().toISOString(),
    },
  };
}

export function fail(
  tool: string,
  error: ToolError,
  extra: { durationMs: number; dryRun?: boolean } = { durationMs: 0 },
): ToolResult<never> {
  return {
    ok: false,
    error,
    meta: {
      tool,
      durationMs: extra.durationMs,
      ...(extra.dryRun === undefined ? {} : { dryRun: extra.dryRun }),
      ts: new Date().toISOString(),
    },
  };
}

/** Application error carrying a structured error code. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, opts: { hint?: string; details?: unknown } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    if (opts.hint !== undefined) this.hint = opts.hint;
    if (opts.details !== undefined) this.details = opts.details;
  }
}
