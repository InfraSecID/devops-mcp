import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { callTool } from '../../src/tools/index.js';
import { resetConfig } from '../../src/config/env.js';
import { resetRateLimiter } from '../../src/lib/tool.js';

const requests: Array<{ url: string; method: string; body: string | null }> = [];

const server = setupServer(
  http.get('https://api.github.com/repos/acme/app/actions/runs', ({ request }) => {
    requests.push({ url: request.url, method: request.method, body: null });
    return HttpResponse.json({
      total_count: 3,
      workflow_runs: [
        {
          id: 1,
          name: 'ci',
          status: 'completed',
          conclusion: 'success',
          head_branch: 'main',
          html_url: 'https://github.com/acme/app/actions/runs/1',
          created_at: '2026-12-13T10:00:00Z',
          event: 'push',
        },
        {
          id: 2,
          name: 'ci',
          status: 'in_progress',
          conclusion: null,
          head_branch: 'feat/x',
          html_url: 'https://github.com/acme/app/actions/runs/2',
          created_at: '2026-12-13T11:00:00Z',
          event: 'pull_request',
        },
      ],
    });
  }),
  http.post('https://deploy.example.com/hooks', async ({ request }) => {
    const body = await request.text();
    requests.push({ url: request.url, method: request.method, body });
    return HttpResponse.json({ id: 'deploy-123', status: 'queued' }, { status: 202 });
  }),
  http.get('https://api.example.test/v1/users', ({ request }) => {
    requests.push({ url: request.url, method: request.method, body: null });
    const url = new URL(request.url);
    const q = url.searchParams.get('q') ?? '';
    if (q.includes("'")) {
      return new Response('SQL syntax error near quote', { status: 500 });
    }
    return HttpResponse.json({ users: [] });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

beforeEach(() => {
  resetConfig();
  resetRateLimiter();
  requests.length = 0;
});

afterEach(() => {
  server.resetHandlers();
  resetConfig();
  delete process.env.GITHUB_REPOSITORY;
  delete process.env.ALLOW_WRITE;
  delete process.env.TARGET_ALLOWLIST;
  delete process.env.DEPLOY_APPROVAL_TOKEN;
  delete process.env.DEPLOY_WEBHOOK_URL;
});

describe('devops.ci.pipeline_status', () => {
  it('returns GitHub workflow runs', async () => {
    process.env.GITHUB_REPOSITORY = 'acme/app';
    resetConfig();
    const result = await callTool('devops.ci.pipeline_status', { limit: 5 });
    expect(result.ok).toBe(true);
    const data = result.data as {
      provider: string;
      count: number;
      allGreen: boolean;
      runs: Array<{ id: number; conclusion: string; branch: string }>;
    };
    expect(data.provider).toBe('github');
    expect(data.count).toBe(2);
    expect(data.allGreen).toBe(false);
    expect(data.runs[0].id).toBe(1);
    expect(requests[0].url).toContain('per_page=5');
  });

  it('requires a repository when none is configured', async () => {
    const result = await callTool('devops.ci.pipeline_status', {});
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('CONFIG_MISSING');
    expect(result.error?.hint).toContain('GITHUB_REPOSITORY');
  });

  it('rejects an invalid repository slug', async () => {
    const result = await callTool('devops.ci.pipeline_status', { repo: 'not a repo' });
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });

  it('maps network failures to a structured error', async () => {
    process.env.GITHUB_REPOSITORY = 'acme/app';
    resetConfig();
    server.use(http.get('https://api.github.com/repos/acme/app/actions/runs', () => HttpResponse.error()));
    const result = await callTool('devops.ci.pipeline_status', {});
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('COMMAND_FAILED');
    expect(result.error?.hint).toBeTruthy();
  });
});

describe('devops.deploy.trigger (write tool)', () => {
  it('sends a real deployment request when fully approved', async () => {
    process.env.ALLOW_WRITE = 'true';
    process.env.DEPLOY_APPROVAL_TOKEN = 'tok-123';
    process.env.DEPLOY_WEBHOOK_URL = 'https://deploy.example.com/hooks';
    resetConfig();

    const result = await callTool('devops.deploy.trigger', {
      environment: 'production',
      service: 'api',
      ref: 'v1.4.2',
      dryRun: false,
      confirm: true,
      approvalToken: 'tok-123',
    });

    expect(result.ok).toBe(true);
    expect(result.meta.dryRun).toBeUndefined();
    expect(requests[0].method).toBe('POST');
    const payload = JSON.parse(requests[0].body ?? '{}') as {
      environment: string;
      service: string;
      ref: string;
    };
    expect(payload).toMatchObject({ environment: 'production', service: 'api', ref: 'v1.4.2' });
    expect((result.data as { response: { id: string } }).response.id).toBe('deploy-123');
  });

  it('rejects a wrong approval token', async () => {
    process.env.ALLOW_WRITE = 'true';
    process.env.DEPLOY_APPROVAL_TOKEN = 'tok-123';
    process.env.DEPLOY_WEBHOOK_URL = 'https://deploy.example.com/hooks';
    resetConfig();

    const result = await callTool('devops.deploy.trigger', {
      environment: 'production',
      dryRun: false,
      confirm: true,
      approvalToken: 'wrong',
    });
    expect(result.error?.code).toBe('FORBIDDEN');
    expect(requests).toHaveLength(0);
  });

  it('reports CONFIG_MISSING when no webhook is configured', async () => {
    process.env.ALLOW_WRITE = 'true';
    resetConfig();
    const result = await callTool('devops.deploy.trigger', {
      environment: 'staging',
      dryRun: false,
      confirm: true,
    });
    expect(result.error?.code).toBe('CONFIG_MISSING');
    expect(result.error?.hint).toContain('DEPLOY_WEBHOOK_URL');
  });

  it('refuses production deployments without an approval token configured', async () => {
    process.env.ALLOW_WRITE = 'true';
    process.env.DEPLOY_WEBHOOK_URL = 'https://deploy.example.com/hooks';
    resetConfig();
    const result = await callTool('devops.deploy.trigger', {
      environment: 'production',
      dryRun: false,
      confirm: true,
    });
    expect(result.error?.code).toBe('FORBIDDEN');
    expect(result.error?.message).toContain('DEPLOY_APPROVAL_TOKEN');
  });
});

describe('bughunter.fuzz.http', () => {
  it('rejects hosts outside TARGET_ALLOWLIST before any request', async () => {
    process.env.TARGET_ALLOWLIST = 'api.example.test';
    resetConfig();

    const result = await callTool('bughunter.fuzz.http', { url: 'https://evil.example.com/api' });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('FORBIDDEN');
    expect(result.error?.hint).toContain('TARGET_ALLOWLIST');
    expect(requests).toHaveLength(0);
  });

  it('rejects everything when TARGET_ALLOWLIST is empty', async () => {
    const result = await callTool('bughunter.fuzz.http', { url: 'https://api.example.test/api' });
    expect(result.error?.code).toBe('FORBIDDEN');
    expect(requests).toHaveLength(0);
  });

  it('rejects non-http schemes', async () => {
    process.env.TARGET_ALLOWLIST = 'api.example.test';
    resetConfig();
    const result = await callTool('bughunter.fuzz.http', { url: 'file:///etc/passwd' });
    expect(result.error?.code).toBe('FORBIDDEN');
  });

  it('fuzzes an allowlisted host and flags anomalous responses', async () => {
    process.env.TARGET_ALLOWLIST = 'api.example.test';
    resetConfig();

    const result = await callTool('bughunter.fuzz.http', {
      url: 'https://api.example.test/v1/users',
      payloads: ["'", 'ok-payload'],
      matchers: ['SQL syntax error'],
    });

    expect(result.ok).toBe(true);
    const data = result.data as {
      sent: number;
      interestingCount: number;
      outcomes: Array<{ status: number; indicators: string[] }>;
    };
    expect(data.sent).toBe(2);
    expect(data.interestingCount).toBeGreaterThanOrEqual(1);
    const quoteOutcome = data.outcomes.find((o) => o.status === 500);
    expect(quoteOutcome?.indicators).toContain('server-error');
    expect(requests).toHaveLength(2);
  });

  it('validates the URL shape', async () => {
    process.env.TARGET_ALLOWLIST = 'api.example.test';
    resetConfig();
    const result = await callTool('bughunter.fuzz.http', { url: 'not-a-url' });
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });

  it('caps the number of payloads', async () => {
    process.env.TARGET_ALLOWLIST = 'api.example.test';
    resetConfig();
    const result = await callTool('bughunter.fuzz.http', {
      url: 'https://api.example.test/v1/users',
      payloads: Array.from({ length: 51 }, (_, i) => `payload-${i}`),
    });
    expect(result.error?.code).toBe('VALIDATION_ERROR');
    expect(requests).toHaveLength(0);
  });
});
