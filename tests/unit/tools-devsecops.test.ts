import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ExecModule from '../../src/lib/exec.js';
import type { ExecResult } from '../../src/lib/exec.js';
import { AppError } from '../../src/lib/result.js';
import { callTool } from '../../src/tools/index.js';
import { resetConfig } from '../../src/config/env.js';
import { resetRateLimiter } from '../../src/lib/tool.js';
import { scanStore } from '../../src/lib/store.js';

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
    command: 'tool',
    args: [],
    stdout: '',
    stderr: '',
    code: 0,
    timedOut: false,
    durationMs: 4,
    ...partial,
  };
}

beforeEach(() => {
  resetConfig();
  resetRateLimiter();
  runCommand.mockReset();
  runCommandOk.mockReset();
  runCommand.mockResolvedValue(execResult());
  runCommandOk.mockResolvedValue(execResult());
  scanStore.clear();
});

afterEach(() => {
  resetConfig();
});

describe('devsecops.scan.secrets', () => {
  it('detects the planted fixture secrets', async () => {
    const result = await callTool('devsecops.scan.secrets', { path: 'tests/fixtures/repo' });
    expect(result.ok).toBe(true);
    const data = result.data as {
      findings: Array<{ ruleId: string; evidence: string; file: string }>;
      bySeverity: { critical: number; high: number };
    };
    const rules = data.findings.map((f) => f.ruleId);
    expect(rules).toContain('aws-access-key-id');
    expect(rules).toContain('jwt');
    expect(data.bySeverity.critical).toBeGreaterThan(0);
    // Evidence must be redacted — never the raw secret.
    expect(JSON.stringify(result)).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(JSON.stringify(result)).not.toContain('SuperSecret123!');
  });

  it('stores the result for the scan://latest resource', async () => {
    await callTool('devsecops.scan.secrets', { path: 'tests/fixtures/repo' });
    const record = scanStore.get('devsecops.scan.secrets');
    expect(record).toBeDefined();
    expect(record?.findings).toBeGreaterThan(0);
    expect(record?.riskScore).toBeGreaterThan(0);
  });

  it('rejects paths outside the repository root', async () => {
    const result = await callTool('devsecops.scan.secrets', { path: '../../etc' });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('FORBIDDEN');
  });

  it('returns NOT_FOUND for a missing path', async () => {
    const result = await callTool('devsecops.scan.secrets', { path: 'no/such/dir' });
    expect(result.error?.code).toBe('NOT_FOUND');
  });

  it('reports zero findings for a clean directory', async () => {
    const result = await callTool('devsecops.scan.secrets', { path: 'tests/fixtures/repo/infra' });
    expect(result.ok).toBe(true);
    expect((result.data as { findings: unknown[] }).findings).toHaveLength(0);
  });
});

describe('devsecops.scan.dependencies', () => {
  it('parses npm audit output into CVE findings', async () => {
    runCommand.mockResolvedValue(
      execResult({
        command: 'npm',
        code: 1,
        stdout: JSON.stringify({
          vulnerabilities: {
            lodash: {
              severity: 'high',
              via: [{ title: 'Prototype Pollution', url: 'https://example.com', cwe: ['CWE-1321'] }],
              range: '<4.17.21',
              fixAvailable: { version: '4.17.21' },
            },
            minimist: { severity: 'moderate', via: ['minimist prototype pollution'], range: '<1.2.6' },
          },
        }),
      }),
    );

    const result = await callTool('devsecops.scan.dependencies', { path: '.' });
    expect(result.ok).toBe(true);
    const data = result.data as {
      count: number;
      bySeverity: { high: number; moderate: number };
      findings: Array<{ package: string; cwe?: string }>;
    };
    expect(data.count).toBe(2);
    expect(data.bySeverity.high).toBe(1);
    expect(data.findings.find((f) => f.package === 'lodash')?.cwe).toBe('CWE-1321');
  });

  it('returns BINARY_NOT_FOUND for a missing scanner binary', async () => {
    runCommand.mockRejectedValue(
      new AppError('BINARY_NOT_FOUND', 'trivy missing', { hint: 'install trivy' }),
    );
    const result = await callTool('devsecops.scan.dependencies', { path: '.', tool: 'trivy' });
    expect(result.error?.code).toBe('BINARY_NOT_FOUND');
    expect(result.error?.hint).toBe('install trivy');
  });

  it('returns COMMAND_FAILED when the scanner emits garbage', async () => {
    runCommand.mockResolvedValue(execResult({ stdout: '<html>500</html>' }));
    const result = await callTool('devsecops.scan.dependencies', { path: '.' });
    expect(result.error?.code).toBe('COMMAND_FAILED');
  });
});

describe('devsecops.scan.container', () => {
  it('parses trivy image output', async () => {
    runCommand.mockResolvedValue(
      execResult({
        stdout: JSON.stringify({
          Results: [
            {
              Target: 'alpine 3.19',
              Vulnerabilities: [
                { VulnerabilityID: 'CVE-2024-1111', PkgName: 'openssl', Severity: 'CRITICAL', Title: 'UAF' },
                { VulnerabilityID: 'CVE-2024-2222', PkgName: 'zlib', Severity: 'HIGH', Title: 'corruption' },
              ],
            },
          ],
        }),
      }),
    );
    const result = await callTool('devsecops.scan.container', { image: 'ghcr.io/acme/api:1.2.3' });
    expect(result.ok).toBe(true);
    const data = result.data as { count: number; bySeverity: { critical: number; high: number } };
    expect(data.count).toBe(2);
    expect(data.bySeverity.critical).toBe(1);
    expect(runCommand).toHaveBeenCalledWith(
      'trivy',
      expect.arrayContaining(['image', 'ghcr.io/acme/api:1.2.3']),
    );
  });

  it('validates the image reference', async () => {
    const result = await callTool('devsecops.scan.container', { image: 'not a valid image!' });
    expect(result.error?.code).toBe('VALIDATION_ERROR');
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('propagates BINARY_NOT_FOUND when trivy is absent', async () => {
    runCommand.mockRejectedValue(
      new AppError('BINARY_NOT_FOUND', 'trivy missing', { hint: 'install trivy' }),
    );
    const result = await callTool('devsecops.scan.container', { image: 'nginx:latest' });
    expect(result.error?.code).toBe('BINARY_NOT_FOUND');
  });
});

describe('devsecops.scan.iac', () => {
  it('parses checkov failures', async () => {
    runCommand.mockResolvedValue(
      execResult({
        stdout: JSON.stringify({
          results: {
            failed_checks: [
              {
                check_id: 'CKV_AWS_18',
                check_name: 'access logging',
                severity: 'MEDIUM',
                file_path: '/s3.tf',
                resource: 'aws_s3_bucket.logs',
              },
            ],
          },
          summary: { passed: 41, failed: 1 },
        }),
      }),
    );
    const result = await callTool('devsecops.scan.iac', { path: 'tests/fixtures/repo' });
    expect(result.ok).toBe(true);
    const data = result.data as { count: number; findings: Array<{ checkId: string }> };
    expect(data.count).toBe(1);
    expect(data.findings[0].checkId).toBe('CKV_AWS_18');
  });

  it('blocks traversal in the scan path', async () => {
    const result = await callTool('devsecops.scan.iac', { path: '../../etc' });
    expect(result.error?.code).toBe('FORBIDDEN');
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('propagates a missing checkov binary', async () => {
    runCommand.mockRejectedValue(
      new AppError('BINARY_NOT_FOUND', 'checkov missing', { hint: 'pip install checkov' }),
    );
    const result = await callTool('devsecops.scan.iac', { path: '.' });
    expect(result.error?.hint).toBe('pip install checkov');
  });
});

describe('devsecops.sbom.generate', () => {
  it('produces a CycloneDX document from package.json', async () => {
    const result = await callTool('devsecops.sbom.generate', { path: 'tests/fixtures/repo' });
    expect(result.ok).toBe(true);
    const data = result.data as {
      componentCount: number;
      serialNumber: string;
      sbom: { bomFormat: string; specVersion: string; components: Array<{ name: string }> };
    };
    expect(data.sbom.bomFormat).toBe('CycloneDX');
    expect(data.sbom.specVersion).toBe('1.5');
    expect(data.componentCount).toBe(2);
    expect(data.sbom.components.map((c) => c.name).sort()).toEqual(['express', 'lodash']);
    expect(data.serialNumber).toMatch(
      /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('includes devDependencies when requested', async () => {
    const result = await callTool('devsecops.sbom.generate', {
      path: 'tests/fixtures/repo',
      includeDev: true,
    });
    expect((result.data as { componentCount: number }).componentCount).toBe(3);
  });

  it('is deterministic for the same input', async () => {
    const a = await callTool('devsecops.sbom.generate', { path: 'tests/fixtures/repo' });
    const b = await callTool('devsecops.sbom.generate', { path: 'tests/fixtures/repo' });
    expect((a.data as { serialNumber: string }).serialNumber).toBe(
      (b.data as { serialNumber: string }).serialNumber,
    );
  });

  it('returns NOT_FOUND without a package.json', async () => {
    const result = await callTool('devsecops.sbom.generate', { path: 'tests/fixtures/repo/infra' });
    expect(result.error?.code).toBe('NOT_FOUND');
  });

  it('degrades to BINARY_NOT_FOUND for image SBOMs without syft', async () => {
    runCommand.mockRejectedValue(new AppError('BINARY_NOT_FOUND', 'syft missing', { hint: 'install syft' }));
    const result = await callTool('devsecops.sbom.generate', { image: 'nginx:latest' });
    expect(result.error?.code).toBe('BINARY_NOT_FOUND');
  });
});

describe('devsecops.policy.check', () => {
  it('parses conftest violations', async () => {
    runCommand.mockResolvedValue(
      execResult({
        code: 1,
        stdout: JSON.stringify({
          results: [
            {
              file: 'deployment.yaml',
              failures: ['must set memory limits'],
              warnings: ['use read-only root'],
              successes: 3,
            },
          ],
        }),
      }),
    );
    const result = await callTool('devsecops.policy.check', { path: 'tests/fixtures/repo' });
    expect(result.ok).toBe(true);
    const data = result.data as { compliant: boolean; failures: number; warnings: number };
    expect(data.compliant).toBe(false);
    expect(data.failures).toBe(1);
    expect(data.warnings).toBe(1);
  });

  it('reports compliance when nothing fails', async () => {
    runCommand.mockResolvedValue(execResult({ stdout: JSON.stringify({ results: [] }) }));
    const result = await callTool('devsecops.policy.check', { path: '.' });
    expect((result.data as { compliant: boolean }).compliant).toBe(true);
  });

  it('propagates a missing conftest binary', async () => {
    runCommand.mockRejectedValue(
      new AppError('BINARY_NOT_FOUND', 'conftest missing', { hint: 'install conftest' }),
    );
    const result = await callTool('devsecops.policy.check', { path: '.' });
    expect(result.error?.code).toBe('BINARY_NOT_FOUND');
  });
});

describe('devsecops.report.summary', () => {
  it('returns NOT_FOUND before any scan ran', async () => {
    const result = await callTool('devsecops.report.summary', {});
    expect(result.error?.code).toBe('NOT_FOUND');
    expect(result.error?.hint).toContain('devsecops.scan');
  });

  it('aggregates stored scans into a risk score', async () => {
    await callTool('devsecops.scan.secrets', { path: 'tests/fixtures/repo' });
    const result = await callTool('devsecops.report.summary', {});
    expect(result.ok).toBe(true);
    const data = result.data as {
      riskScore: number;
      riskLevel: string;
      totalFindings: number;
      breakdown: Array<{ tool: string }>;
      recommendations: string[];
    };
    expect(data.riskScore).toBeGreaterThan(0);
    expect(data.totalFindings).toBeGreaterThan(0);
    expect(data.breakdown[0].tool).toBe('devsecops.scan.secrets');
    expect(data.recommendations.length).toBeGreaterThan(0);
  });

  it('filters by tool when requested', async () => {
    await callTool('devsecops.scan.secrets', { path: 'tests/fixtures/repo' });
    const miss = await callTool('devsecops.report.summary', { tool: 'devsecops.scan.container' });
    expect(miss.error?.code).toBe('NOT_FOUND');
  });
});
