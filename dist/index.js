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
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { allTools, assertRegistryIntegrity } from './tools/index.js';
import { executeTool, toContent } from './lib/tool.js';
import { registerResources } from './resources/index.js';
import { registerPrompts } from './prompts/index.js';
import { runSelfTest } from './selftest.js';
import { logger, setLogLevel } from './lib/logger.js';
import { getConfig, ConfigError } from './config/env.js';
import { startHttpServer } from './http.js';
const VERSION = '0.1.0';
function printUsage() {
    process.stdout.write([
        'devops-mcp — DevOps / DevSecOps / BugHunter MCP server',
        '',
        'Usage:',
        '  node dist/index.js                serve over stdio (default)',
        '  node dist/index.js --http         serve over HTTP on --port (default 3000)',
        '  node dist/index.js --port <n>     HTTP port',
        '  node dist/index.js --selftest     run offline checks and exit 0/1',
        '  node dist/index.js --version      print version',
        '  node dist/index.js --help         print this help',
        '',
        `Tools registered: ${allTools.length}`,
        '',
    ].join('\n'));
}
/** Build a fully wired MCP server (tools + resources + prompts). */
export function createServer() {
    const config = getConfig();
    assertRegistryIntegrity();
    const server = new McpServer({ name: 'devops-mcp', version: VERSION }, {
        instructions: [
            'devops-mcp exposes DevOps, DevSecOps and BugHunter tools.',
            `Write operations are ${config.ALLOW_WRITE ? 'ENABLED (ALLOW_WRITE=true)' : 'disabled (dry-run only)'}.`,
            `Outbound fuzzing allowlist: ${config.TARGET_ALLOWLIST.length > 0
                ? config.TARGET_ALLOWLIST.join(', ')
                : 'empty (all targets rejected)'}.`,
            'Every tool returns { ok, data?, error?, meta } as JSON text.',
        ].join(' '),
    });
    for (const def of allTools) {
        server.registerTool(def.name, { title: def.name, description: def.description, inputSchema: def.inputSchema }, async (args) => toContent(await executeTool(def, args)));
    }
    registerResources(server);
    registerPrompts(server);
    return server;
}
async function main() {
    const args = process.argv.slice(2);
    if (args.includes('--help') || args.includes('-h')) {
        printUsage();
        process.exit(0);
    }
    if (args.includes('--version') || args.includes('-v')) {
        process.stdout.write(`${VERSION}\n`);
        process.exit(0);
    }
    let config;
    try {
        config = getConfig();
    }
    catch (err) {
        if (err instanceof ConfigError) {
            process.stderr.write(`${JSON.stringify({ ok: false, error: { code: 'CONFIG_MISSING', message: err.message, details: err.issues } })}\n`);
            process.exit(2);
        }
        throw err;
    }
    setLogLevel(config.LOG_LEVEL);
    if (args.includes('--selftest')) {
        const report = await runSelfTest();
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        process.exit(report.ok ? 0 : 1);
    }
    const httpIndex = args.indexOf('--http');
    if (httpIndex !== -1) {
        const portIndex = args.indexOf('--port');
        const port = portIndex !== -1 && args[portIndex + 1] ? Number(args[portIndex + 1]) : 3000;
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            process.stderr.write('invalid --port value\n');
            process.exit(2);
        }
        const handle = await startHttpServer(createServer, { port });
        logger.info('http.listening', { port: handle.port, tools: allTools.length });
        process.stdout.write(`devops-mcp listening on http://127.0.0.1:${handle.port}/mcp\n`);
        const shutdown = async () => {
            await handle.close();
            process.exit(0);
        };
        process.on('SIGINT', shutdown);
        process.on('SIGTERM', shutdown);
        return;
    }
    const server = createServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
    logger.info('stdio.connected', { tools: allTools.length, version: VERSION });
    const shutdown = async () => {
        await server.close();
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}
main().catch((err) => {
    logger.error('server.crashed', { message: err instanceof Error ? err.message : String(err) });
    process.exit(1);
});
//# sourceMappingURL=index.js.map