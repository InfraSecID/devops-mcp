/** Docker tools — read-only inspection of local containers. */
import { z } from 'zod';
import { defineTool } from '../../lib/tool.js';
import { ok } from '../../lib/result.js';
import { runCommandOk } from '../../lib/exec.js';
const containerSchema = z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, 'invalid container name/id')
    .min(1)
    .max(128);
export const dockerPs = defineTool({
    name: 'devops.docker.ps',
    description: 'List Docker containers (running by default).',
    inputSchema: z.object({
        all: z.boolean().default(false),
        limit: z.number().int().min(1).max(500).default(100),
        label: z
            .string()
            .regex(/^[a-zA-Z0-9_.-]+(=[^\s]*)?$/, 'invalid docker label filter')
            .optional(),
    }),
    handler: async (input) => {
        const args = ['ps', '--format', '{{json .}}'];
        if (input.all)
            args.push('--all');
        if (input.limit)
            args.push(`--limit=${input.limit}`);
        if (input.label)
            args.push('--filter', `label=${input.label}`);
        const result = await runCommandOk('docker', args);
        const containers = result.stdout
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
            .flatMap((line) => {
            try {
                const raw = JSON.parse(line);
                return [
                    {
                        id: raw.ID ?? raw.Id ?? '',
                        name: raw.Names ?? raw.Name ?? '',
                        image: raw.Image ?? '',
                        status: raw.Status ?? '',
                        state: raw.State ?? '',
                        ports: raw.Ports ?? '',
                    },
                ];
            }
            catch {
                return [];
            }
        });
        return ok('devops.docker.ps', { count: containers.length, containers }, { durationMs: result.durationMs });
    },
});
export const dockerLogs = defineTool({
    name: 'devops.docker.logs',
    description: 'Fetch logs of a Docker container (supports tail and since).',
    inputSchema: z.object({
        container: containerSchema,
        tail: z.number().int().min(1).max(10_000).optional(),
        lines: z.number().int().min(1).max(10_000).optional(),
        since: z
            .string()
            .regex(/^\d+[smh]$/, 'since must look like 30s, 15m or 24h')
            .optional(),
        timestamps: z.boolean().default(false),
    }),
    handler: async (input) => {
        const args = ['logs'];
        const tail = input.tail ?? input.lines;
        if (tail !== undefined)
            args.push(`--tail=${tail}`);
        if (input.since)
            args.push(`--since=${input.since}`);
        if (input.timestamps)
            args.push('--timestamps');
        args.push(input.container);
        const result = await runCommandOk('docker', args);
        return ok('devops.docker.logs', {
            container: input.container,
            bytes: result.stdout.length,
            lines: result.stdout.split('\n').length,
            output: result.stdout,
        }, { durationMs: result.durationMs });
    },
});
export const dockerTools = [dockerPs, dockerLogs];
//# sourceMappingURL=docker.js.map