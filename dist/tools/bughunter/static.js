/**
 * bughunter.static.scan — run Semgrep with a security oriented ruleset.
 * Requires the `semgrep` binary (structured BINARY_NOT_FOUND otherwise).
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { runCommand } from '../../lib/exec.js';
import { resolveInsideRoot } from '../../lib/guard.js';
import { scanStore } from '../../lib/store.js';
const RULESET_PRESETS = ['security', 'owasp-top-ten', 'secrets'];
const RULESET_CONFIG = {
    security: 'p/security-audit',
    'owasp-top-ten': 'p/owasp-top-ten',
    secrets: 'p/secrets',
};
export const staticScan = defineTool({
    name: 'bughunter.static.scan',
    description: 'Run Semgrep static analysis with security / OWASP / secrets rulesets. Read-only.',
    inputSchema: z.object({
        path: z.string().min(1).max(1024).default('.'),
        rulesets: z.array(z.enum(RULESET_PRESETS)).min(1).max(5).default(['security', 'secrets']),
        extraConfig: z.string().max(256).optional(),
        timeoutSeconds: z.number().int().min(5).max(600).default(120),
    }),
    handler: async (input, ctx) => {
        const target = resolveInsideRoot(ctx.config.REPO_ROOT, input.path);
        const args = ['scan', '--json', '--metrics', 'off', '--quiet'];
        for (const ruleset of input.rulesets)
            args.push('--config', RULESET_CONFIG[ruleset]);
        if (input.extraConfig)
            args.push('--config', input.extraConfig);
        args.push(target);
        const result = await runCommand('semgrep', args, { timeoutMs: input.timeoutSeconds * 1000 });
        let report;
        try {
            report = JSON.parse(result.stdout);
        }
        catch {
            return fail('bughunter.static.scan', {
                code: 'COMMAND_FAILED',
                message: 'semgrep did not return JSON',
                hint: 'install semgrep (https://semgrep.dev/docs/getting-started/)',
                details: { exitCode: result.code, stderr: result.stderr.slice(0, 800) },
            });
        }
        const results = report.results ?? [];
        const bySeverity = { error: 0, warning: 0, info: 0 };
        for (const finding of results) {
            const severity = String(finding.extra?.severity ?? 'info');
            bySeverity[severity] = (bySeverity[severity] ?? 0) + 1;
        }
        const record = scanStore.set('bughunter.static.scan', {
            summary: `${results.length} static finding(s)`,
            findings: results.length,
            riskScore: Math.min(100, bySeverity.error * 15 + bySeverity.warning * 5 + results.length),
            payload: { results, errors: report.errors ?? [] },
        });
        return ok('bughunter.static.scan', {
            rulesets: input.rulesets,
            count: results.length,
            bySeverity,
            errors: (report.errors ?? []).map((e) => e.message ?? 'unknown error'),
            storedAs: record.tool,
            durationMs: result.durationMs,
        });
    },
});
export const staticTools = [staticScan];
//# sourceMappingURL=static.js.map