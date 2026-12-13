/**
 * CI pipeline status tool — supports GitHub Actions and GitLab CI.
 * Uses the REST API (no external binary required); unit tested with msw.
 */
import { z } from 'zod';
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { httpJson } from '../../lib/http.js';
import { getConfig } from '../../config/env.js';
const repoSchema = z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, 'expected "owner/repo"');
export const ciPipelineStatus = defineTool({
    name: 'devops.ci.pipeline_status',
    description: 'Get the latest CI pipeline/workflow runs for a repository (GitHub Actions or GitLab CI).',
    inputSchema: z.object({
        provider: z.enum(['github', 'gitlab']).optional(),
        repo: repoSchema.optional(),
        branch: z.string().max(255).optional(),
        workflow: z.string().max(255).optional(),
        limit: z.number().int().min(1).max(50).default(5),
    }),
    handler: async (input, ctx) => {
        const config = ctx.config ?? getConfig();
        const provider = input.provider ?? config.CI_PROVIDER;
        const repo = input.repo ?? config.GITHUB_REPOSITORY;
        if (provider === 'github') {
            if (!repo) {
                return fail('devops.ci.pipeline_status', {
                    code: 'CONFIG_MISSING',
                    message: 'no repository specified and GITHUB_REPOSITORY is not set',
                    hint: 'pass repo="owner/name" or set GITHUB_REPOSITORY',
                });
            }
            const url = new URL(`https://api.github.com/repos/${repo}/actions/runs`);
            if (input.branch)
                url.searchParams.set('branch', input.branch);
            if (input.workflow)
                url.searchParams.set('workflow', input.workflow);
            url.searchParams.set('per_page', String(input.limit));
            const headers = {
                accept: 'application/vnd.github+json',
                'user-agent': 'devops-mcp',
            };
            if (config.GITHUB_TOKEN)
                headers.authorization = `Bearer ${config.GITHUB_TOKEN}`;
            const payload = await httpJson(url.toString(), { headers });
            const runs = (payload.workflow_runs ?? []).map((run) => ({
                id: run.id,
                name: run.name,
                status: run.status,
                conclusion: run.conclusion ?? 'pending',
                branch: run.head_branch,
                event: run.event,
                url: run.html_url,
                createdAt: run.created_at,
            }));
            return ok('devops.ci.pipeline_status', {
                provider: 'github',
                repo,
                count: runs.length,
                total: payload.total_count ?? runs.length,
                allGreen: runs.length > 0 && runs.every((r) => r.conclusion === 'success'),
                runs,
            });
        }
        // GitLab
        const projectId = config.GITLAB_PROJECT_ID ?? repo;
        if (!projectId) {
            return fail('devops.ci.pipeline_status', {
                code: 'CONFIG_MISSING',
                message: 'GITLAB_PROJECT_ID (or repo) is required for the gitlab provider',
                hint: 'set GITLAB_PROJECT_ID=12345',
            });
        }
        const url = new URL(`https://gitlab.com/api/v4/projects/${encodeURIComponent(projectId)}/pipelines?per_page=${input.limit}`);
        if (input.branch)
            url.searchParams.set('ref', input.branch);
        const headers = { 'user-agent': 'devops-mcp' };
        if (config.GITLAB_TOKEN)
            headers['private-token'] = config.GITLAB_TOKEN;
        const pipelines = await httpJson(url.toString(), { headers });
        return ok('devops.ci.pipeline_status', {
            provider: 'gitlab',
            repo: projectId,
            count: pipelines.length,
            allGreen: pipelines.length > 0 && pipelines.every((p) => p.status === 'success'),
            runs: pipelines.map((p) => ({
                id: p.id,
                status: p.status,
                conclusion: p.status,
                branch: p.ref,
                url: p.web_url,
                createdAt: p.created_at,
            })),
        });
    },
});
export const ciTools = [ciPipelineStatus];
//# sourceMappingURL=ci.js.map