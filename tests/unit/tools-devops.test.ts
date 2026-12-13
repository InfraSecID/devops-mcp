import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ExecModule from '../../src/lib/exec.js';
import type { ExecResult } from '../../src/lib/exec.js';
import { AppError } from '../../src/lib/result.js';
import { callTool } from '../../src/tools/index.js';
import { resetConfig } from '../../src/config/env.js';
import { resetRateLimiter } from '../../src/lib/tool.js';

const runCommand = vi.fn();
const runCommandOk = vi.fn();

vi.mock('../../src/lib/exec.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ExecModule>();
  return {
    ...actual,
    runCommand: (...args: unknown[]) => runCommand(...args),
    runCommandOk: (...args: unknown[]) => runCommandOk(...args),
    hasBinary: (...args: unknown[]) => runCommand(...args),
  };
});

function execResult(partial: Partial<ExecResult> = {}): ExecResult {
  return {
    command: 'kubectl',
    args: [],
    stdout: '',
    stderr: '',
    code: 0,
    timedOut: false,
    durationMs: 3,
    ...partial,
  };
}

beforeEach(() => {
  resetConfig();
  resetRateLimiter();
  runCommand.mockReset();
  runCommandOk.mockReset();
  runCommandOk.mockResolvedValue(execResult());
  runCommand.mockResolvedValue(execResult());
  delete process.env.ALLOW_WRITE;
  delete process.env.DEPLOY_APPROVAL_TOKEN;
  delete process.env.DEPLOY_WEBHOOK_URL;
});

afterEach(() => {
  resetConfig();
  delete process.env.ALLOW_WRITE;
});

describe('devops.k8s.get_pods', () => {
  it('parses kubectl output into structured pods', async () => {
    runCommandOk.mockResolvedValue(
      execResult({
        stdout: JSON.stringify({
          items: [
            {
              metadata: {
                name: 'api-abc',
                labels: { app: 'api' },
                creationTimestamp: '2026-12-13T09:00:00Z',
              },
              spec: { nodeName: 'node-1' },
              status: { phase: 'Running', containerStatuses: [{ ready: true, restartCount: 2 }] },
            },
          ],
        }),
      }),
    );

    const result = await callTool('devops.k8s.get_pods', { namespace: 'prod' });
    expect(result.ok).toBe(true);
    const data = result.data as { count: number; pods: Array<{ name: string; restarts: number }> };
    expect(data.count).toBe(1);
    expect(data.pods[0].name).toBe('api-abc');
    expect(data.pods[0].restarts).toBe(2);
    expect(runCommandOk).toHaveBeenCalledWith('kubectl', expect.arrayContaining(['-n', 'prod']));
  });

  it('passes a label selector to kubectl', async () => {
    runCommandOk.mockResolvedValue(execResult({ stdout: '{"items":[]}' }));
    await callTool('devops.k8s.get_pods', { labelSelector: 'app=api' });
    expect(runCommandOk).toHaveBeenCalledWith('kubectl', expect.arrayContaining(['-l', 'app=api']));
  });

  it('rejects an invalid label selector before spawning', async () => {
    const result = await callTool('devops.k8s.get_pods', { labelSelector: 'app:api; rm -rf /' });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('VALIDATION_ERROR');
    expect(runCommandOk).not.toHaveBeenCalled();
  });

  it('returns BINARY_NOT_FOUND when kubectl is missing', async () => {
    runCommandOk.mockRejectedValue(
      new AppError('BINARY_NOT_FOUND', 'required binary "kubectl" was not found in PATH', {
        hint: 'install kubectl',
      }),
    );
    const result = await callTool('devops.k8s.get_pods', {});
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('BINARY_NOT_FOUND');
    expect(result.error?.hint).toContain('install kubectl');
  });

  it('returns COMMAND_FAILED on malformed JSON', async () => {
    runCommandOk.mockResolvedValue(execResult({ stdout: 'not json' }));
    const result = await callTool('devops.k8s.get_pods', {});
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('COMMAND_FAILED');
  });
});

describe('devops.k8s.logs', () => {
  it('forwards tail/since/lines as safe arguments', async () => {
    await callTool('devops.k8s.logs', { pod: 'api-abc', tail: 50, since: '15m', lines: 100 });
    expect(runCommandOk).toHaveBeenCalledWith('kubectl', [
      'logs',
      'api-abc',
      '-n',
      'default',
      '--tail=50',
      '--since=15m',
    ]);
  });

  it('rejects a pod name that could smuggle a CLI flag', async () => {
    const result = await callTool('devops.k8s.logs', { pod: '--kubeconfig=/tmp/evil' });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('VALIDATION_ERROR');
    expect(runCommandOk).not.toHaveBeenCalled();
  });

  it('rejects an invalid --since value', async () => {
    const result = await callTool('devops.k8s.logs', { pod: 'api', since: '2 days' });
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });
});

describe('devops.k8s.apply (write tool)', () => {
  const manifest = 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: demo\n';

  it('defaults to dry-run and never spawns a process', async () => {
    const result = await callTool('devops.k8s.apply', { manifest });
    expect(result.ok).toBe(true);
    expect(result.meta.dryRun).toBe(true);
    expect((result.data as { dryRun: boolean }).dryRun).toBe(true);
    expect((result.data as { plannedCommand: string[] }).plannedCommand).toContain('apply');
    expect(runCommand).not.toHaveBeenCalled();
    expect(runCommandOk).not.toHaveBeenCalled();
  });

  it('stays in dry-run when confirm is missing', async () => {
    const result = await callTool('devops.k8s.apply', { manifest, dryRun: false });
    expect(result.ok).toBe(true);
    expect(result.meta.dryRun).toBe(true);
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('rejects real execution when ALLOW_WRITE is not set', async () => {
    const result = await callTool('devops.k8s.apply', { manifest, dryRun: false, confirm: true });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('FORBIDDEN');
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('blocks path traversal in manifestPath', async () => {
    const result = await callTool('devops.k8s.apply', { manifestPath: '../../etc/passwd' });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('FORBIDDEN');
  });

  it('requires manifest or manifestPath', async () => {
    const result = await callTool('devops.k8s.apply', {});
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });
});

describe('devops.k8s.rollout_status', () => {
  it('reports a completed rollout', async () => {
    runCommand.mockResolvedValue(execResult({ stdout: 'deployment "api" successfully rolled out' }));
    const result = await callTool('devops.k8s.rollout_status', { name: 'api' });
    expect(result.ok).toBe(true);
    expect((result.data as { complete: boolean }).complete).toBe(true);
  });

  it('surfaces kubectl failures as COMMAND_FAILED', async () => {
    runCommand.mockResolvedValue(execResult({ code: 1, stdout: '', stderr: 'error: not found' }));
    const result = await callTool('devops.k8s.rollout_status', { name: 'missing' });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('COMMAND_FAILED');
  });
});

describe('devops.docker.*', () => {
  it('lists containers from docker ps --format json', async () => {
    runCommandOk.mockResolvedValue(
      execResult({
        stdout:
          '{"ID":"abc","Names":"/api","Image":"img:1","Status":"Up 2 hours","State":"running","Ports":"80->80"}\n',
      }),
    );
    const result = await callTool('devops.docker.ps', {});
    expect(result.ok).toBe(true);
    const data = result.data as { count: number; containers: Array<{ name: string }> };
    expect(data.count).toBe(1);
    expect(data.containers[0].name).toBe('/api');
  });

  it('returns BINARY_NOT_FOUND when docker is missing', async () => {
    runCommandOk.mockRejectedValue(
      new AppError('BINARY_NOT_FOUND', 'docker missing', { hint: 'install docker' }),
    );
    const result = await callTool('devops.docker.ps', {});
    expect(result.error?.code).toBe('BINARY_NOT_FOUND');
    expect(result.error?.hint).toBe('install docker');
  });

  it('fetches container logs with tail', async () => {
    runCommandOk.mockResolvedValue(execResult({ stdout: 'line1\nline2' }));
    const result = await callTool('devops.docker.logs', { container: 'api', tail: 10 });
    expect(runCommandOk).toHaveBeenCalledWith('docker', ['logs', '--tail=10', 'api']);
    expect((result.data as { lines: number }).lines).toBe(2);
  });

  it('rejects an invalid container name', async () => {
    const result = await callTool('devops.docker.logs', { container: '-f /etc/passwd' });
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });
});

describe('devops.deploy.trigger (write tool)', () => {
  it('defaults to a dry-run plan', async () => {
    const result = await callTool('devops.deploy.trigger', { environment: 'production' });
    expect(result.ok).toBe(true);
    expect(result.meta.dryRun).toBe(true);
    const data = result.data as { wouldDeploy: { environment: string } };
    expect(data.wouldDeploy.environment).toBe('production');
  });

  it('stays dry-run without confirm', async () => {
    const result = await callTool('devops.deploy.trigger', { environment: 'staging', dryRun: false });
    expect(result.ok).toBe(true);
    expect(result.meta.dryRun).toBe(true);
  });

  it('requires ALLOW_WRITE for real deployment', async () => {
    const result = await callTool('devops.deploy.trigger', {
      environment: 'staging',
      dryRun: false,
      confirm: true,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('FORBIDDEN');
  });

  it('rejects unknown environments', async () => {
    const result = await callTool('devops.deploy.trigger', { environment: 'production-evil' });
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });
});
