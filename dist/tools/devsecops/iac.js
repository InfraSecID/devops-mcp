/**
 * devsecops.scan.iac — infrastructure-as-code scanning (checkov or tfsec)
 * for Terraform files and Kubernetes manifests. Read-only.
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { runCommand } from '../../lib/exec.js';
import { resolveInsideRoot } from '../../lib/guard.js';
import { scanStore } from '../../lib/store.js';
export const scanIac = defineTool({
    name: 'devsecops.scan.iac',
    description: 'Scan Terraform / Kubernetes manifests for IaC misconfigurations (checkov or tfsec). Read-only.',
    inputSchema: z.object({
        path: z.string().min(1).max(1024).default('.'),
        tool: z.enum(['checkov', 'tfsec']).default('checkov'),
        severityThreshold: z.enum(['low', 'medium', 'high', 'critical']).default('high'),
    }),
    handler: async (input, ctx) => {
        const target = resolveInsideRoot(ctx.config.REPO_ROOT, input.path);
        if (input.tool === 'checkov') {
            const result = await runCommand('checkov', ['-d', target, '-o', 'json', '--quiet', '--soft-fail', '--compact'], { cwd: ctx.config.REPO_ROOT });
            let report;
            try {
                report = JSON.parse(result.stdout);
            }
            catch {
                return fail('devsecops.scan.iac', {
                    code: 'COMMAND_FAILED',
                    message: 'checkov did not return JSON',
                    hint: 'install checkov (pip install checkov) and re-run',
                    details: { exitCode: result.code, stderr: result.stderr.slice(0, 500) },
                });
            }
            const failed = report.results?.failed_checks ?? [];
            const findings = failed.map((check) => ({
                checkId: check.check_id ?? 'unknown',
                name: check.check_name ?? '',
                severity: (check.severity ?? 'medium').toLowerCase(),
                file: check.file_path ?? '',
                resource: check.resource ?? '',
                ...(check.guidelines ? { remediation: check.guidelines } : {}),
            }));
            const record = scanStore.set('devsecops.scan.iac', {
                summary: `${findings.length} IaC misconfiguration(s)`,
                findings: findings.length,
                riskScore: Math.min(100, findings.length * 5),
                payload: { findings },
            });
            return ok('devsecops.scan.iac', {
                tool: 'checkov',
                target,
                count: findings.length,
                passed: report.summary?.passed ?? null,
                findings,
                storedAs: record.tool,
                durationMs: result.durationMs,
            });
        }
        const result = await runCommand('tfsec', ['--format', 'json', target], { cwd: ctx.config.REPO_ROOT });
        if (result.code !== 0 && !result.stdout.trim()) {
            return fail('devsecops.scan.iac', {
                code: 'COMMAND_FAILED',
                message: `tfsec exited with code ${result.code}`,
                hint: 'install tfsec (https://tfsec.dev/)',
                details: { stderr: result.stderr.slice(0, 500) },
            });
        }
        let payload;
        try {
            payload = JSON.parse(result.stdout);
        }
        catch {
            return fail('devsecops.scan.iac', { code: 'COMMAND_FAILED', message: 'tfsec returned malformed JSON' });
        }
        const findings = (payload.results ?? []).map((res) => {
            const location = res.location;
            return {
                checkId: String(res.rule_id ?? res.rule_description ?? 'unknown'),
                name: String(res.rule_description ?? ''),
                severity: String(res.severity ?? 'medium').toLowerCase(),
                file: String(location?.filename ?? res.filename ?? ''),
                resource: String(res.resource ?? ''),
                ...(typeof res.description === 'string' ? { remediation: res.description } : {}),
            };
        });
        const record = scanStore.set('devsecops.scan.iac', {
            summary: `${findings.length} IaC misconfiguration(s)`,
            findings: findings.length,
            riskScore: Math.min(100, findings.length * 5),
            payload: { findings },
        });
        return ok('devsecops.scan.iac', {
            tool: 'tfsec',
            target,
            count: findings.length,
            findings,
            storedAs: record.tool,
            durationMs: result.durationMs,
        });
    },
});
export const iacTools = [scanIac];
//# sourceMappingURL=iac.js.map