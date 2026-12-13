/**
 * devsecops.report.summary — aggregate the latest scan results stored by the
 * other devsecops tools into a single risk summary. Read-only.
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { scanStore } from '../../lib/store.js';
export const reportSummary = defineTool({
    name: 'devsecops.report.summary',
    description: 'Aggregate the latest scan results into a risk score and an actionable summary.',
    inputSchema: z.object({
        tool: z.string().max(128).optional(),
        riskThreshold: z.number().int().min(0).max(100).default(50),
    }),
    handler: async (input) => {
        const records = input.tool
            ? [scanStore.get(input.tool)].filter((r) => r !== undefined)
            : scanStore.list();
        if (records.length === 0) {
            return fail('devsecops.report.summary', {
                code: 'NOT_FOUND',
                message: input.tool ? `no scan stored for "${input.tool}"` : 'no scans have been run yet',
                hint: 'run a devsecops.scan.* tool first, then aggregate the results',
            });
        }
        const totalFindings = records.reduce((sum, record) => sum + record.findings, 0);
        // Weighted average of per-scan risk scores, scaled by finding counts.
        const weighted = totalFindings > 0
            ? records.reduce((sum, record) => sum + record.riskScore * Math.max(1, record.findings), 0) /
                records.reduce((sum, record) => sum + Math.max(1, record.findings), 0)
            : 0;
        const riskScore = Math.round(Math.min(100, weighted));
        const breakdown = records.map((record) => ({
            tool: record.tool,
            summary: record.summary,
            findings: record.findings,
            riskScore: record.riskScore,
            ts: record.ts,
        }));
        const recommendations = [];
        if (riskScore >= input.riskThreshold) {
            recommendations.push(`overall risk ${riskScore} is at or above threshold ${input.riskThreshold} — prioritise remediation`);
        }
        for (const record of records) {
            if (record.findings > 0)
                recommendations.push(`resolve ${record.findings} finding(s) from ${record.tool}`);
        }
        if (recommendations.length === 0)
            recommendations.push('no findings recorded — keep scanning in CI');
        return ok('devsecops.report.summary', {
            riskScore,
            riskLevel: riskScore >= 70 ? 'critical' : riskScore >= 50 ? 'high' : riskScore >= 25 ? 'medium' : 'low',
            totalFindings,
            scans: records.length,
            breakdown,
            recommendations,
        });
    },
});
export const reportTools = [reportSummary];
//# sourceMappingURL=report.js.map