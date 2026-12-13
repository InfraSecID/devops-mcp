/**
 * Deployment trigger — always dry-run unless explicitly confirmed AND
 * `ALLOW_WRITE=true` AND a valid approval token is presented.
 */
import { z } from 'zod';
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { resolveWriteMode } from '../../lib/guard.js';
import { httpJson } from '../../lib/http.js';
import { getConfig } from '../../config/env.js';
export const deployTrigger = defineTool({
    name: 'devops.deploy.trigger',
    description: 'Trigger a deployment. Dry-run by default; real deployments require dryRun:false, confirm:true, ALLOW_WRITE=true and a matching approval token.',
    inputSchema: z.object({
        environment: z.enum(['dev', 'staging', 'uat', 'production']),
        service: z
            .string()
            .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, 'invalid service name')
            .optional(),
        ref: z
            .string()
            .regex(/^[A-Za-z0-9._/-]{1,255}$/, 'invalid git ref')
            .default('main'),
        approvalToken: z.string().max(512).optional(),
        dryRun: z.boolean().default(true),
        confirm: z.boolean().default(false),
    }),
    handler: async (input, ctx) => {
        const config = ctx.config ?? getConfig();
        const mode = resolveWriteMode(input, config.ALLOW_WRITE);
        const payload = {
            environment: input.environment,
            service: input.service ?? 'default',
            ref: input.ref,
            requestedAt: new Date().toISOString(),
            actor: 'devops-mcp',
        };
        if (mode.mode === 'dry-run') {
            return ok('devops.deploy.trigger', {
                dryRun: true,
                reason: mode.reason,
                wouldDeploy: payload,
                webhook: config.DEPLOY_WEBHOOK_URL ?? null,
                requiredForRealExecution: [
                    'dryRun: false',
                    'confirm: true',
                    'ALLOW_WRITE=true',
                    'approvalToken matching DEPLOY_APPROVAL_TOKEN (when set)',
                ],
            }, { durationMs: 0, dryRun: true });
        }
        if (config.DEPLOY_APPROVAL_TOKEN) {
            if (!input.approvalToken || input.approvalToken !== config.DEPLOY_APPROVAL_TOKEN) {
                return fail('devops.deploy.trigger', {
                    code: 'FORBIDDEN',
                    message: 'missing or invalid approval token for a real deployment',
                    hint: 'supply approvalToken matching the server DEPLOY_APPROVAL_TOKEN',
                });
            }
        }
        if (!config.DEPLOY_WEBHOOK_URL) {
            return fail('devops.deploy.trigger', {
                code: 'CONFIG_MISSING',
                message: 'DEPLOY_WEBHOOK_URL is not configured',
                hint: 'set DEPLOY_WEBHOOK_URL=https://deploy.example/hooks',
            });
        }
        if (input.environment === 'production' && !config.DEPLOY_APPROVAL_TOKEN) {
            return fail('devops.deploy.trigger', {
                code: 'FORBIDDEN',
                message: 'production deployments require DEPLOY_APPROVAL_TOKEN to be configured',
                hint: 'set DEPLOY_APPROVAL_TOKEN in the server environment',
            });
        }
        const response = await httpJson(config.DEPLOY_WEBHOOK_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'devops-mcp' },
            body: JSON.stringify(payload),
        });
        return ok('devops.deploy.trigger', { dryRun: false, accepted: true, payload, response }, { durationMs: 0 });
    },
});
export const deployTools = [deployTrigger];
//# sourceMappingURL=deploy.js.map