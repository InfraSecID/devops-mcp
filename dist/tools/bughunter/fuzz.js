/**
 * bughunter.fuzz.http — send a bounded set of payloads to an endpoint.
 *
 * SECURITY: the target host must be listed in TARGET_ALLOWLIST (comma
 * separated). Anything else — including DNS names that are not in the list —
 * is rejected with FORBIDDEN before a single packet leaves the process.
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { assertAllowlistedTarget } from '../../lib/guard.js';
import { httpRequest } from '../../lib/http.js';
import { redact } from '../../lib/redact.js';
const DEFAULT_PAYLOADS = [
    "'",
    "' OR '1'='1",
    '"><script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '../../etc/passwd',
    '../../../../../../etc/passwd',
    '{{7*7}}',
    '${7*7}',
    '{{config.items()}}',
    'A'.repeat(1025),
];
const INTERESTING_STATUS = new Set([500, 502, 503, 504, 401, 403, 408, 429]);
export const fuzzHttp = defineTool({
    name: 'bughunter.fuzz.http',
    description: 'Send diagnostic payloads to an allowlisted HTTP endpoint and report anomalous responses. The target host MUST be in TARGET_ALLOWLIST.',
    inputSchema: z.object({
        url: z.string().url('must be an absolute http(s) URL').max(2048),
        method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']).default('GET'),
        payloads: z.array(z.string().min(1).max(4096)).min(1).max(50).optional(),
        headers: z.record(z.string().max(128), z.string().max(2048)).optional(),
        body: z.string().max(50_000).optional(),
        matchers: z.array(z.string().min(1).max(200)).max(10).optional(),
        timeoutMs: z.number().int().min(100).max(30_000).default(5_000),
    }),
    handler: async (input, ctx) => {
        // 1. Allowlist enforcement happens BEFORE any network activity.
        let target;
        try {
            target = assertAllowlistedTarget(input.url, ctx.config.TARGET_ALLOWLIST);
        }
        catch (err) {
            const message = err instanceof Error ? err.message : 'target not allowed';
            return fail('bughunter.fuzz.http', {
                code: 'FORBIDDEN',
                message,
                hint: 'set TARGET_ALLOWLIST to a comma separated list of permitted hosts',
                details: { allowlist: ctx.config.TARGET_ALLOWLIST, requested: input.url },
            });
        }
        const payloads = input.payloads ?? DEFAULT_PAYLOADS;
        const outcomes = [];
        for (const payload of payloads) {
            const url = new URL(target.toString());
            const isBodyMethod = ['POST', 'PUT', 'PATCH'].includes(input.method);
            // The payload travels in the query string so every verb exercises it.
            url.searchParams.set('q', payload);
            const started = Date.now();
            try {
                const response = await httpRequest(url.toString(), {
                    method: input.method,
                    headers: {
                        'user-agent': 'devops-mcp-fuzz/0.1',
                        ...(input.headers ?? {}),
                        ...(isBodyMethod && input.body ? { 'content-type': 'application/json' } : {}),
                    },
                    ...(isBodyMethod && input.body
                        ? { body: input.body.replace('{{payload}}', JSON.stringify(payload)) }
                        : {}),
                    timeoutMs: input.timeoutMs,
                    throwOnStatus: false,
                });
                const indicators = [];
                if (response.status >= 500)
                    indicators.push('server-error');
                if (response.status === 429)
                    indicators.push('rate-limited');
                if (response.status === 401)
                    indicators.push('auth-required');
                if (response.status === 403)
                    indicators.push('forbidden');
                if (response.status >= 300 && response.status < 400)
                    indicators.push('redirect');
                for (const matcher of input.matchers ?? []) {
                    if (response.body.includes(matcher))
                        indicators.push(`matched:${matcher}`);
                }
                if (response.body.includes(payload) && payload.length > 1)
                    indicators.push('reflection');
                outcomes.push({
                    payload: redact(payload).slice(0, 120),
                    status: response.status,
                    elapsedMs: Date.now() - started,
                    bytes: response.body.length,
                    reflected: indicators.includes('reflection'),
                    interesting: INTERESTING_STATUS.has(response.status) ||
                        indicators.some((i) => i.startsWith('matched:') || i === 'server-error'),
                    indicators,
                    snippet: redact(response.body.slice(0, 300)),
                });
            }
            catch (err) {
                outcomes.push({
                    payload: redact(payload).slice(0, 120),
                    status: 0,
                    elapsedMs: Date.now() - started,
                    bytes: 0,
                    reflected: false,
                    interesting: true,
                    indicators: [`error:${err instanceof Error ? err.message : String(err)}`],
                    snippet: '',
                });
            }
        }
        const interesting = outcomes.filter((o) => o.interesting);
        return ok('bughunter.fuzz.http', {
            target: target.origin + target.pathname,
            host: target.hostname,
            method: input.method,
            sent: outcomes.length,
            interestingCount: interesting.length,
            outcomes,
            note: 'payloads are sent only to allowlisted hosts; bodies are redacted',
        }, { durationMs: 0 });
    },
});
export const fuzzTools = [fuzzHttp];
//# sourceMappingURL=fuzz.js.map