/**
 * Tool definition helpers and the single execution pipeline every tool goes
 * through: rate limit → zod validation → handler → structured envelope.
 */
import type { z } from 'zod';
import { type ToolResult } from './result.js';
import { RateLimiter } from './rate-limit.js';
import { type Config } from '../config/env.js';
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
export declare function defineTool<T extends z.ZodObject<z.ZodRawShape>>(def: ToolDef<T>): AnyToolDef;
export declare function getRateLimiter(): RateLimiter;
/** Test helper — rebuilds the limiter with the current configuration. */
export declare function resetRateLimiter(): void;
/**
 * Execute a tool: never throws — always resolves to a `ToolResult`.
 */
export declare function executeTool(def: AnyToolDef, rawInput: unknown): Promise<ToolResult>;
/** Convert a tool result into MCP text content. */
export declare function toContent(result: ToolResult): {
    content: Array<{
        type: 'text';
        text: string;
    }>;
    isError?: boolean;
};
