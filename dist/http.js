/**
 * Optional HTTP (Streamable HTTP) transport — enabled with `--http`.
 * The stdio transport remains the primary transport.
 */
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { logger } from './lib/logger.js';
export async function startHttpServer(createServer, options) {
    const sessions = new Map();
    const httpServer = http.createServer(async (req, res) => {
        const url = req.url ?? '/';
        // Health probe for load balancers / smoke tests.
        if (req.method === 'GET' && (url === '/health' || url.startsWith('/health?'))) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({
                ok: true,
                service: 'devops-mcp',
                sessions: sessions.size,
                ts: new Date().toISOString(),
            }));
            return;
        }
        if (!url.startsWith('/mcp')) {
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: 'use POST /mcp' } }));
            return;
        }
        const sessionId = req.headers['mcp-session-id'];
        const active = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
        try {
            if (req.method === 'POST') {
                if (active) {
                    await active.transport.handleRequest(req, res);
                    return;
                }
                // New session (initialize) — stateful mode with an in-memory store.
                const server = createServer();
                const transport = new StreamableHTTPServerTransport({
                    sessionIdGenerator: () => randomUUID(),
                    onsessioninitialized: (id) => {
                        sessions.set(id, { server, transport });
                    },
                    onsessionclosed: (id) => {
                        sessions.delete(id);
                    },
                    enableJsonResponse: true,
                });
                await server.connect(transport);
                await transport.handleRequest(req, res);
                return;
            }
            if (!active) {
                res.writeHead(404, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: 'unknown MCP session' } }));
                return;
            }
            await active.transport.handleRequest(req, res);
        }
        catch (err) {
            logger.error('http.request_failed', { message: err instanceof Error ? err.message : String(err) });
            if (!res.headersSent) {
                res.writeHead(500, { 'content-type': 'application/json' });
            }
            res.end(JSON.stringify({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'request failed' } }));
        }
    });
    await new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(options.port, options.host ?? '127.0.0.1', () => resolve());
    });
    const address = httpServer.address();
    const port = typeof address === 'object' && address ? address.port : options.port;
    return {
        port,
        close: async () => {
            for (const session of sessions.values()) {
                await session.transport.close();
                await session.server.close();
            }
            sessions.clear();
            await new Promise((resolve, reject) => {
                httpServer.close((err) => (err ? reject(err) : resolve()));
            });
        },
    };
}
//# sourceMappingURL=http.js.map