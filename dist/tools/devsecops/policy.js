/**
 * devsecops.policy.check — evaluate policy-as-code (conftest) against
 * manifests. Read-only.
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { runCommand } from '../../lib/exec.js';
import { resolveInsideRoot } from '../../lib/guard.js';
import { scanStore } from '../../lib/store.js';
export const policyCheck = defineTool({
    name: 'devsecops.policy.check',
    description: 'Evaluate OPA/conftest policies against Kubernetes manifests or Terraform files. Read-only.',
    inputSchema: z.object({
        path: z.string().min(1).max(1024).default('.'),
        policyPath: z.string().max(512).default('policy'),
        namespace: z.string().max(128).default('main'),
    }),
    handler: async (input, ctx) => {
        const target = resolveInsideRoot(ctx.config.REPO_ROOT, input.path);
        const policyDir = resolveInsideRoot(ctx.config.REPO_ROOT, input.policyPath);
        const result = await runCommand('conftest', ['test', target, '--policy', policyDir, '--namespace', input.namespace, '--output', 'json'], { cwd: ctx.config.REPO_ROOT });
        // conftest exits 1 when policies fail — JSON is still on stdout.
        if (result.code !== 0 && !result.stdout.trim()) {
            return fail('devsecops.policy.check', {
                code: 'COMMAND_FAILED',
                message: `conftest exited with code ${result.code}`,
                hint: 'install conftest (https://www.conftest.dev/) and check the policy path',
                details: { stderr: result.stderr.slice(0, 1000) },
            });
        }
        let report;
        try {
            report = JSON.parse(result.stdout);
        }
        catch {
            return fail('devsecops.policy.check', {
                code: 'COMMAND_FAILED',
                message: 'conftest did not return JSON',
                details: { stdout: result.stdout.slice(0, 300) },
            });
        }
        const violations = [];
        for (const entry of report.results ?? []) {
            if ((entry.failures?.length ?? 0) > 0 || (entry.warnings?.length ?? 0) > 0) {
                violations.push({
                    file: entry.file ?? entry.filename ?? 'unknown',
                    messages: entry.failures ?? [],
                    warnings: entry.warnings ?? [],
                });
            }
        }
        const failureCount = violations.reduce((sum, v) => sum + v.messages.length, 0);
        const warningCount = violations.reduce((sum, v) => sum + v.warnings.length, 0);
        const record = scanStore.set('devsecops.policy.check', {
            summary: `${failureCount} policy violation(s), ${warningCount} warning(s)`,
            findings: failureCount + warningCount,
            riskScore: Math.min(100, failureCount * 10 + warningCount * 2),
            payload: { violations },
        });
        return ok('devsecops.policy.check', {
            compliant: failureCount === 0,
            failures: failureCount,
            warnings: warningCount,
            violations,
            storedAs: record.tool,
            durationMs: result.durationMs,
        });
    },
});
export const policyTools = [policyCheck];
//# sourceMappingURL=policy.js.map