/**
 * Tool definition helpers and the single execution pipeline every tool goes
 * through: rate limit → zod validation → handler → structured envelope.
 */
import type { z } from 'zod';
import { AppError, fail, type ErrorCode, type ToolResult } from './result.js';
import { RateLimiter } from './rate-limit.js';
import { redactDeep } from './redact.js';
import { logger } from './logger.js';
import { getConfig, type Config } from '../config/env.js';

export interface ToolContext {
  config: Config;
}

export interface ToolDef<T extends z.ZodTypeAny = z.ZodObject<z.ZodRawShape>> {
  name: string;
  description: string;
  /** Zod object schema used both for MCP inputSchema and runtime validation. */
  inputSchema: T;
  handler: (input: z.infer<T>, ctx: ToolContext) => Promise<ToolResult>;
}

export type AnyToolDef = ToolDef<z.ZodObject<z.ZodRawShape>>;

/**
 * Identity helper that gives every tool a concrete `AnyToolDef` type without
 * forcing casts at each call site.
 */
export function defineTool<T extends z.ZodObject<z.ZodRawShape>>(def: ToolDef<T>): AnyToolDef {
  return def as unknown as AnyToolDef;
}

let limiter: RateLimiter | null = null;

export function getRateLimiter(): RateLimiter {
  if (!limiter) {
    limiter = new RateLimiter({ limitPerMinute: getConfig().RATE_LIMIT_PER_MINUTE });
  }
  return limiter;
}

/** Test helper — rebuilds the limiter with the current configuration. */
export function resetRateLimiter(): void {
  limiter = null;
}

function errorCodeFor(err: unknown): ErrorCode {
  if (err instanceof AppError) return err.code;
  return 'INTERNAL_ERROR';
}

/**
 * Execute a tool: never throws — always resolves to a `ToolResult`.
 */
export async function executeTool(def: AnyToolDef, rawInput: unknown): Promise<ToolResult> {
  const started = Date.now();
  const duration = () => Date.now() - started;

  // 1. rate limit
  const rateLimiter = getRateLimiter();
  if (!rateLimiter.tryConsume(def.name)) {
    const retryAfter = rateLimiter.retryAfterSeconds(def.name);
    logger.warn('tool.rate_limited', { tool: def.name, retryAfter });
    return fail(
      def.name,
      {
        code: 'RATE_LIMITED',
        message: `rate limit exceeded for ${def.name} (10 req/min default)`,
        hint: `retry in ${retryAfter}s or raise RATE_LIMIT_PER_MINUTE`,
      },
      { durationMs: duration() },
    );
  }

  // 2. input validation
  const parsed = def.inputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.') || '(root)',
      message: issue.message,
    }));
    return fail(
      def.name,
      {
        code: 'VALIDATION_ERROR',
        message: `invalid input for ${def.name}: ${details.map((d) => `${d.path} ${d.message}`).join('; ')}`,
        hint: 'check the tool input schema',
        details,
      },
      { durationMs: duration() },
    );
  }

  // 3. handler
  try {
    const result = await def.handler(parsed.data, { config: getConfig() });
    const meta = result.meta;
    const normalized: ToolResult = {
      ...result,
      meta: {
        tool: def.name,
        durationMs: duration(),
        ...(meta?.dryRun === undefined ? {} : { dryRun: meta.dryRun }),
        ts: new Date().toISOString(),
      },
    };
    logger.debug('tool.ok', { tool: def.name, durationMs: normalized.meta.durationMs, ok: normalized.ok });
    return redactDeep(normalized);
  } catch (err) {
    const code = errorCodeFor(err);
    const message = err instanceof Error ? err.message : String(err);
    const hint = err instanceof AppError ? err.hint : 'unexpected internal error';
    const details = err instanceof AppError ? err.details : undefined;
    logger.error('tool.failed', { tool: def.name, code, message });
    return fail(
      def.name,
      {
        code,
        message,
        ...(hint === undefined ? {} : { hint }),
        ...(details === undefined ? {} : { details }),
      },
      { durationMs: duration() },
    );
  }
}

/** Convert a tool result into MCP text content. */
export function toContent(result: ToolResult): {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
} {
  return {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    ...(result.ok ? {} : { isError: true }),
  };
}
