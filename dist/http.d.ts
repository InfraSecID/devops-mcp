import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
export interface HttpServerHandle {
    port: number;
    close: () => Promise<void>;
}
export declare function startHttpServer(createServer: () => McpServer, options: {
    port: number;
    host?: string;
}): Promise<HttpServerHandle>;
