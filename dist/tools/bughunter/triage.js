/**
 * bughunter.triage — heuristic classification of findings into
 * true-positive / false-positive / needs-review with a confidence score.
 */
import { defineTool } from '../../lib/tool.js';
import { ok } from '../../lib/result.js';
import { z } from 'zod';
const findingSchema = z.object({
    id: z.string().max(128).optional(),
    title: z.string().min(1).max(400),
    rule: z.string().max(256).optional(),
    file: z.string().max(512).optional(),
    severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).optional(),
    confidence: z.string().max(64).optional(),
    evidence: z.string().max(4000).optional(),
    endpoint: z.string().max(2048).optional(),
});
const FP_PATTERNS = [
    /\b(example|sample|dummy|placeholder|fixture|mock|fake|test[-_ ]?only)\b/i,
    /\b(todo|fixme|do not ship|for demonstration)\b/i,
    /(^|\/)(test|tests|__tests__|spec|mocks|fixtures|examples?)\//i,
    /\.(test|spec|mock|fixture)\.[a-z]+$/i,
];
const TP_PATTERNS = [
    /\b(eval|exec|system|passthru|shell_exec|child_process)\s*\(/i,
    /\b(deserializ|pickle\.loads|yaml\.load\(|marshal\.load)\b/i,
    /\b(sql|query)\s*[:=].*\+\s*(req|request|input|params)/i,
    /\b(cross[- ]site scripting|sql injection|remote code execution|auth(entication)? bypass)\b/i,
    /dangerouslysetinnerhtml|innerHTML\s*=/i,
    /\b(hardcoded|hard-coded)\s+(password|secret|key|token)\b/i,
];
const SEVERITY_WEIGHT = {
    critical: 40,
    high: 30,
    medium: 15,
    low: 5,
    info: 1,
};
/** Pure triage heuristic — exported for unit testing. */
export function triageFinding(finding, index) {
    const reasons = [];
    let fpScore = 0;
    let tpScore = 0;
    const haystack = [finding.title, finding.rule ?? '', finding.file ?? '', finding.evidence ?? '']
        .join('\n')
        .trim();
    for (const pattern of FP_PATTERNS) {
        if (pattern.test(haystack)) {
            fpScore += 3;
            reasons.push(`matches false-positive pattern ${pattern}`);
        }
    }
    for (const pattern of TP_PATTERNS) {
        if (pattern.test(haystack)) {
            tpScore += 4;
            reasons.push(`matches true-positive pattern ${pattern}`);
        }
    }
    const severity = finding.severity ?? 'medium';
    tpScore += SEVERITY_WEIGHT[severity] ?? 10;
    reasons.push(`severity ${severity} contributes ${SEVERITY_WEIGHT[severity] ?? 10} points`);
    if (finding.confidence) {
        const confidence = finding.confidence.toLowerCase();
        if (confidence.includes('high')) {
            tpScore += 10;
            reasons.push('scanner reported high confidence');
        }
        else if (confidence.includes('low')) {
            fpScore += 8;
            reasons.push('scanner reported low confidence');
        }
    }
    if (finding.endpoint) {
        tpScore += 5;
        reasons.push('finding is reachable through an endpoint');
    }
    let verdict;
    if (tpScore - fpScore >= 25)
        verdict = 'true-positive';
    else if (fpScore - tpScore >= 10)
        verdict = 'false-positive';
    else
        verdict = 'needs-review';
    const total = tpScore + fpScore || 1;
    const confidence = Math.min(99, Math.max(10, Math.round((Math.abs(tpScore - fpScore) / total) * 100)));
    return {
        id: finding.id ?? `finding-${index + 1}`,
        title: finding.title,
        verdict,
        confidence,
        score: Math.min(100, tpScore),
        reasons,
    };
}
export const bughunterTriage = defineTool({
    name: 'bughunter.triage',
    description: 'Classify findings as true positive / false positive / needs review using heuristics.',
    inputSchema: z.object({
        findings: z.array(findingSchema).min(1).max(500),
        promoteNeedsReview: z.boolean().default(false),
    }),
    handler: async (input) => {
        const results = input.findings.map((finding, index) => triageFinding(finding, index));
        const counts = {
            'true-positive': results.filter((r) => r.verdict === 'true-positive').length,
            'false-positive': results.filter((r) => r.verdict === 'false-positive').length,
            'needs-review': results.filter((r) => r.verdict === 'needs-review').length,
        };
        const ordered = [...results].sort((a, b) => b.score - a.score || b.confidence - a.confidence);
        const actionQueue = ordered.filter((r) => r.verdict === 'true-positive' || (input.promoteNeedsReview && r.verdict === 'needs-review'));
        return ok('bughunter.triage', {
            total: results.length,
            counts,
            actionQueue: actionQueue.map((r) => ({ id: r.id, title: r.title, score: r.score })),
            results: ordered,
            summary: `${counts['true-positive']} true positive(s), ${counts['false-positive']} false positive(s), ${counts['needs-review']} need review`,
        });
    },
});
export const triageTools = [bughunterTriage];
//# sourceMappingURL=triage.js.map