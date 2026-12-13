#!/usr/bin/env node
/**
 * devops-mcp — Model Context Protocol server combining DevOps, DevSecOps and
 * BugHunter toolchains.
 *
 * Transports:
 *   - stdio (default):  node dist/index.js
 *   - HTTP (optional):  node dist/index.js --http [--port 3000]
 *
 * Other flags:
 *   - --selftest        run the built-in offline checks and exit 0/1
 *   - --help/--version  usage information
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
/** Build a fully wired MCP server (tools + resources + prompts). */
export declare function createServer(): McpServer;
