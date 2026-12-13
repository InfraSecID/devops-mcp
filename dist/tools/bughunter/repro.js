/**
 * bughunter.repro.generate — turn a finding into human readable
 * reproduction steps plus a minimal PoC (curl / script).
 *
 * The PoC is NEVER executed: it is returned as text for a human to review.
 */
import { defineTool } from '../../lib/tool.js';
import { ok } from '../../lib/result.js';
import { z } from 'zod';
const findingSchema = z.object({
    title: z.string().min(1).max(300),
    severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).default('medium'),
    cwe: z.string().max(64).optional(),
    file: z.string().max(512).optional(),
    line: z.number().int().min(1).max(1_000_000).optional(),
    endpoint: z.string().max(2048).optional(),
    evidence: z.string().max(4000).optional(),
    parameter: z.string().max(128).optional(),
});
const PAYLOAD_BY_CWE = {
    'CWE-79': '\'"><script>alert(document.domain)</script>',
    'CWE-89': "' OR '1'='1' -- ",
    'CWE-22': '../../../../../../etc/passwd',
    'CWE-78': '; id',
    'CWE-918': 'https://attacker.example/collect',
    'CWE-434': '<script>alert(1)</script>.png',
    'CWE-306': '',
    'CWE-862': '',
};
function escapeForShell(value) {
    return `'${value.replace(/'/g, `'\\''`)}'`;
}
export const reproGenerate = defineTool({
    name: 'bughunter.repro.generate',
    description: 'Generate reproduction steps and a minimal PoC (curl) for a finding. The PoC is never executed.',
    inputSchema: z.object({
        finding: findingSchema,
        baseUrl: z.string().url().max(2048).optional(),
        includeScript: z.boolean().default(true),
    }),
    handler: async (input) => {
        const { finding } = input;
        const cwe = finding.cwe ?? 'CWE-000';
        const payload = PAYLOAD_BY_CWE[cwe] ?? '\'"<>';
        const endpoint = finding.endpoint ?? input.baseUrl ?? 'https://target.example/api/v1/resource';
        const steps = [
            `1. Preconditions: access to ${finding.file ?? 'the affected component'}${finding.line ? ` (line ${finding.line})` : ''}.`,
            `2. Craft the request below and send it to ${endpoint}.`,
            `3. Observe the response — the expected vulnerable behaviour is: ${finding.title}.`,
            `4. Compare against the patched build: the payload must be rejected/escaped.`,
            '5. Capture request/response pairs (redact credentials) as evidence.',
        ];
        const param = finding.parameter ?? 'q';
        const curl = [
            `curl -sS -i -X ${finding.endpoint ? 'POST' : 'GET'} \\`,
            `  -H 'content-type: application/json' \\`,
            `  ${escapeForShell(JSON.stringify({ [param]: payload, note: `PoC for ${finding.title}` }))} \\`,
            `  ${escapeForShell(endpoint)}`,
        ].join('\n');
        const script = [
            '#!/usr/bin/env bash',
            '# Auto-generated PoC — REVIEW BEFORE RUNNING.',
            'set -euo pipefail',
            `TARGET=${escapeForShell(endpoint)}`,
            `PAYLOAD=${escapeForShell(payload)}`,
            `echo "[*] ${finding.title.replace(/"/g, "'")}"`,
            'curl -sS -o /tmp/poc-response.txt -w "%{http_code}\\n" \\',
            "  -H 'content-type: application/json' \\",
            `  --data "$(printf '{"%s":"%s"}' ${escapeForShell(param)} "$PAYLOAD")" \\`,
            '  "$TARGET"',
            'echo "[*] response saved to /tmp/poc-response.txt (redact before sharing)"',
        ].join('\n');
        return ok('bughunter.repro.generate', {
            finding: {
                title: finding.title,
                severity: finding.severity,
                cwe,
                file: finding.file ?? null,
                line: finding.line ?? null,
            },
            steps,
            poc: { curl, ...(input.includeScript ? { script } : {}) },
            warnings: [
                'the PoC is generated only — it is never executed by this server',
                'run it solely against systems you are authorised to test',
                'redact credentials and personal data from captured evidence',
            ],
            riskHint: finding.severity === 'critical' || finding.severity === 'high'
                ? 'treat as an emergency: reproduce, then open a blocking fix PR'
                : 'schedule remediation in the current sprint',
        });
    },
});
export const reproTools = [reproGenerate];
//# sourceMappingURL=repro.js.map