/**
 * devsecops.scan.container — Trivy image scan (read-only).
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { runCommand } from '../../lib/exec.js';
import { scanStore } from '../../lib/store.js';
const imageSchema = z
    .string()
    .regex(/^[a-z0-9]+([._-][a-z0-9]+)*(\/[a-z0-9._-]+)*(:[a-z0-9._-]+)?(@sha256:[a-f0-9]{64})?$/i, 'invalid image reference')
    .max(300);
export const scanContainer = defineTool({
    name: 'devsecops.scan.container',
    description: 'Scan a container image for OS and library vulnerabilities with Trivy. Read-only.',
    inputSchema: z.object({
        image: imageSchema,
        severity: z.enum(['LOW,MEDIUM,HIGH,CRITICAL', 'HIGH,CRITICAL', 'CRITICAL']).default('HIGH,CRITICAL'),
        ignoreUnfixed: z.boolean().default(false),
    }),
    handler: async (input) => {
        const args = ['image', '--format', 'json', '--severity', input.severity];
        if (input.ignoreUnfixed)
            args.push('--ignore-unfixed');
        args.push(input.image);
        const result = await runCommand('trivy', args);
        if (result.code !== 0 && !result.stdout.trim()) {
            return fail('devsecops.scan.container', {
                code: 'COMMAND_FAILED',
                message: `trivy image exited with code ${result.code}`,
                hint: 'pull the image first and verify trivy has downloaded its DB',
                details: { stderr: result.stderr.slice(0, 1000) },
            });
        }
        let report;
        try {
            report = JSON.parse(result.stdout);
        }
        catch {
            return fail('devsecops.scan.container', {
                code: 'COMMAND_FAILED',
                message: 'trivy returned malformed JSON',
                details: { stdout: result.stdout.slice(0, 300) },
            });
        }
        const vulnerabilities = [];
        const targets = [];
        for (const res of report.Results ?? []) {
            if (res.Target)
                targets.push(res.Target);
            for (const vuln of res.Vulnerabilities ?? []) {
                vulnerabilities.push({
                    id: String(vuln.VulnerabilityID ?? ''),
                    package: String(vuln.PkgName ?? ''),
                    severity: String(vuln.Severity ?? '').toLowerCase(),
                    installedVersion: String(vuln.InstalledVersion ?? ''),
                    fixedVersion: String(vuln.FixedVersion ?? ''),
                    title: String(vuln.Title ?? ''),
                    url: String(vuln.PrimaryURL ?? ''),
                });
            }
        }
        const bySeverity = {
            critical: vulnerabilities.filter((v) => v.severity === 'critical').length,
            high: vulnerabilities.filter((v) => v.severity === 'high').length,
            medium: vulnerabilities.filter((v) => v.severity === 'medium').length,
            low: vulnerabilities.filter((v) => v.severity === 'low').length,
        };
        const record = scanStore.set('devsecops.scan.container', {
            summary: `${vulnerabilities.length} image vulnerability(ies)`,
            findings: vulnerabilities.length,
            riskScore: Math.min(100, bySeverity.critical * 25 + bySeverity.high * 10 + bySeverity.medium * 3),
            payload: { image: input.image, vulnerabilities, bySeverity },
        });
        return ok('devsecops.scan.container', {
            image: input.image,
            targets,
            count: vulnerabilities.length,
            bySeverity,
            vulnerabilities,
            storedAs: record.tool,
            durationMs: result.durationMs,
        });
    },
});
export const containerTools = [scanContainer];
//# sourceMappingURL=container.js.map