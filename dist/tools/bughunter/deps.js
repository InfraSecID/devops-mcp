/**
 * bughunter.deps.outdated — report outdated dependencies (npm outdated)
 * together with the known-vulnerability signal from `npm audit`.
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { runCommand } from '../../lib/exec.js';
import { resolveInsideRoot } from '../../lib/guard.js';
export const depsOutdated = defineTool({
    name: 'bughunter.deps.outdated',
    description: 'List outdated dependencies and flag known vulnerabilities (npm outdated + npm audit).',
    inputSchema: z.object({
        path: z.string().min(1).max(1024).default('.'),
        includeVulnerable: z.boolean().default(true),
        maxEntries: z.number().int().min(1).max(500).default(100),
    }),
    handler: async (input, ctx) => {
        const root = resolveInsideRoot(ctx.config.REPO_ROOT, input.path);
        const outdated = await runCommand('npm', ['outdated', '--json', '--long'], { cwd: root });
        // npm outdated exits 1 when something is outdated — parse stdout anyway.
        let packages = {};
        if (outdated.stdout.trim()) {
            try {
                packages = JSON.parse(outdated.stdout);
            }
            catch {
                return fail('bughunter.deps.outdated', {
                    code: 'COMMAND_FAILED',
                    message: 'npm outdated returned malformed JSON',
                    hint: 'run "npm outdated --json" manually to debug',
                    details: { exitCode: outdated.code },
                });
            }
        }
        const entries = Object.entries(packages)
            .map(([name, entry]) => ({
            name,
            current: entry.current ?? 'unknown',
            wanted: entry.wanted ?? entry.current ?? 'unknown',
            latest: entry.latest ?? entry.wanted ?? 'unknown',
            type: entry.type ?? 'dependencies',
            majorUpdate: Boolean(entry.isSemverMajor),
        }))
            .sort((a, b) => a.name.localeCompare(b.name))
            .slice(0, input.maxEntries);
        // Known-vulnerability signal (best effort — never fails the whole tool).
        const vulnerable = new Map();
        if (input.includeVulnerable) {
            const audit = await runCommand('npm', ['audit', '--json', '--omit=dev'], { cwd: root });
            if (audit.stdout.trim()) {
                try {
                    const report = JSON.parse(audit.stdout);
                    for (const [name, entry] of Object.entries(report.vulnerabilities ?? {})) {
                        vulnerable.set(name, (entry.severity ?? 'unknown').toLowerCase());
                    }
                }
                catch {
                    /* audit output is optional — ignore parse failures */
                }
            }
        }
        const results = entries.map((entry) => ({
            ...entry,
            vulnerable: vulnerable.has(entry.name),
            vulnerabilitySeverity: vulnerable.get(entry.name) ?? null,
        }));
        return ok('bughunter.deps.outdated', {
            outdatedCount: results.length,
            vulnerableCount: results.filter((r) => r.vulnerable).length,
            majorUpdates: results.filter((r) => r.majorUpdate).length,
            packages: results,
            durationMs: outdated.durationMs,
        });
    },
});
export const depsTools = [depsOutdated];
//# sourceMappingURL=deps.js.map