/**
 * Tool registry — the single source of truth for every tool exposed by
 * devops-mcp. Used by the MCP server, the self-test and the integration
 * tests.
 */
import type { AnyToolDef } from '../lib/tool.js';
import { devopsTools } from './devops/index.js';
import { devsecopsTools } from './devsecops/index.js';
import { bughunterTools } from './bughunter/index.js';
export declare const allTools: AnyToolDef[];
/** Number of tools that must exist — asserted by the self-test. */
export declare const EXPECTED_TOOL_COUNT = 22;
export declare function getTool(name: string): AnyToolDef | undefined;
export declare function toolNames(): string[];
/** Duplicate tool names are a registration bug — fail fast at boot. */
export declare function assertRegistryIntegrity(): void;
/** Convenience used by tests: execute a tool by name with raw input. */
export declare function callTool(name: string, input: unknown): Promise<import("../lib/result.js").ToolResult<unknown>>;
export { devopsTools, devsecopsTools, bughunterTools };
