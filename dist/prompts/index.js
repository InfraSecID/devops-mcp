import { z } from 'zod';
function userMessage(text) {
    return { role: 'user', content: { type: 'text', text } };
}
export function registerPrompts(server) {
    server.registerPrompt('devops.triage_incident', {
        title: 'Triage a Kubernetes incident',
        description: 'Analyse pod logs + status and propose a root cause analysis.',
        argsSchema: {
            logs: z.string().describe('Pod/container logs (already redacted)'),
            podStatus: z.string().optional().describe('Output of devops.k8s.get_pods / describe'),
            namespace: z.string().optional().describe('Kubernetes namespace'),
            since: z.string().optional().describe('Time window, e.g. 15m'),
        },
    }, (args) => ({
        description: 'Root cause analysis for a Kubernetes incident',
        messages: [
            userMessage([
                'You are an SRE performing incident triage.',
                '',
                `Namespace: ${args.namespace ?? 'default'}`,
                args.since ? `Time window: last ${args.since}` : 'Time window: recent logs',
                '',
                '## Pod status',
                args.podStatus ?? '(not provided — ask for devops.k8s.get_pods output)',
                '',
                '## Logs',
                '```',
                args.logs,
                '```',
                '',
                'Produce:',
                '1. Timeline of the failure',
                '2. Most likely root cause (with the log line that proves it)',
                '3. Immediate mitigation',
                '4. Long-term prevention (alerts, probes, resource limits)',
                '5. Confidence level and what data is still missing',
            ].join('\n')),
        ],
    }));
    server.registerPrompt('devsecops.review_pr', {
        title: 'Security review a pull request',
        description: 'Review a PR from a DevSecOps perspective: secrets, dependencies, IaC, code.',
        argsSchema: {
            prDiff: z.string().describe('Unified diff of the pull request'),
            changedFiles: z.string().optional().describe('List of changed files'),
            scanOutput: z.string().optional().describe('Output of devsecops.scan.* tools'),
            notes: z.string().optional().describe('Author notes or risk context'),
        },
    }, (args) => ({
        description: 'Security-focused pull request review',
        messages: [
            userMessage([
                'You are a security engineer reviewing a pull request.',
                '',
                '## Changed files',
                args.changedFiles ?? '(not provided)',
                '',
                '## Scan results',
                args.scanOutput ?? '(none — run devsecops.scan.secrets / scan.dependencies)',
                '',
                '## Diff',
                '```diff',
                args.prDiff,
                '```',
                args.notes ? `\n## Author notes\n${args.notes}` : '',
                '',
                'Review checklist:',
                '- hardcoded secrets or unsafe logging',
                '- vulnerable or outdated dependencies',
                '- injection (command, SQL, path, template)',
                '- authn/authz changes and least-privilege regressions',
                '- IaC misconfigurations (permissions, public exposure, encryption)',
                '- missing tests for the security-relevant paths',
                '',
                'Return: findings with severity + file:line, a verdict (approve / request changes), and required follow-ups.',
            ].join('\n')),
        ],
    }));
    server.registerPrompt('bughunter.triage_findings', {
        title: 'Triage bug bounty findings',
        description: 'Prioritise scan findings by exploitability and business risk.',
        argsSchema: {
            scanOutput: z.string().describe('Raw or structured output of a scan tool'),
            target: z.string().optional().describe('Target application / scope'),
            scopeNotes: z.string().optional().describe('Out-of-scope rules from the bounty program'),
        },
    }, (args) => ({
        description: 'Risk-based triage of security findings',
        messages: [
            userMessage([
                'You are a bug bounty triager.',
                '',
                `Target: ${args.target ?? 'unspecified'}`,
                args.scopeNotes ? `Scope notes: ${args.scopeNotes}` : '',
                '',
                '## Scan output',
                args.scanOutput,
                '',
                'For each finding provide:',
                '- verdict: true positive / false positive / needs review (with reason)',
                '- exploitability (pre-auth? user interaction? privileges required?)',
                '- impact (confidentiality / integrity / availability)',
                '- priority score 1-10 and the single next action',
                '- minimal reproduction steps if it is a true positive',
                '',
                'Finish with a ranked action queue.',
            ].join('\n')),
        ],
    }));
}
//# sourceMappingURL=index.js.map