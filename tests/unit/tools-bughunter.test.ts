import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ExecModule from '../../src/lib/exec.js';
import type { ExecResult } from '../../src/lib/exec.js';
import { AppError } from '../../src/lib/result.js';
import { callTool } from '../../src/tools/index.js';
import { resetConfig } from '../../src/config/env.js';
import { resetRateLimiter } from '../../src/lib/tool.js';
import { parseSemgrepReport } from '../../src/tools/bughunter/sast.js';
import { triageFinding } from '../../src/tools/bughunter/triage.js';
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
    durationMs: 2,
    ...partial,
  };
}

const SEMGREP_JSON = JSON.stringify({
  results: [
    {
      check_id: 'python.lang.security.audit.eval-detected',
      path: 'src/app.py',
      start: { line: 42, col: 5 },
      end: { line: 42, col: 20 },
      extra: {
        message: 'Detected calls to eval()',
        severity: 'error',
        confidence: 'high',
        metadata: {
          cwe: ['CWE-95'],
          'owasp-top-ten': ['A1: Injection'],
          references: ['https://example.com'],
        },
      },
    },
    {
      check_id: 'generic.secrets.security.detected-jwt',
      path: 'tests/legacy.py',
      start: { line: 7 },
      end: { line: 7 },
      extra: {
        message: 'JWT detected',
        severity: 'warning',
        confidence: 'medium',
        metadata: { cwe: ['CWE-798'] },
      },
    },
  ],
  errors: [],
});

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

describe('bughunter.static.scan', () => {
  it('invokes semgrep with the requested rulesets', async () => {
    runCommand.mockResolvedValue(execResult({ command: 'semgrep', stdout: SEMGREP_JSON }));
    const result = await callTool('bughunter.static.scan', { rulesets: ['security', 'owasp-top-ten'] });
    expect(result.ok).toBe(true);
    expect(runCommand).toHaveBeenCalledWith(
      'semgrep',
      expect.arrayContaining(['--config', 'p/security-audit', '--config', 'p/owasp-top-ten']),
      expect.any(Object),
    );
    const data = result.data as { count: number; bySeverity: Record<string, number> };
    expect(data.count).toBe(2);
    expect(data.bySeverity.error).toBe(1);
  });

  it('stores raw results for downstream reporting', async () => {
    runCommand.mockResolvedValue(execResult({ command: 'semgrep', stdout: SEMGREP_JSON }));
    await callTool('bughunter.static.scan', {});
    expect(scanStore.get('bughunter.static.scan')?.findings).toBe(2);
  });

  it('propagates BINARY_NOT_FOUND when semgrep is absent', async () => {
    runCommand.mockRejectedValue(
      new AppError('BINARY_NOT_FOUND', 'semgrep missing', { hint: 'install semgrep' }),
    );
    const result = await callTool('bughunter.static.scan', {});
    expect(result.error?.code).toBe('BINARY_NOT_FOUND');
  });

  it('returns COMMAND_FAILED on non-JSON output', async () => {
    runCommand.mockResolvedValue(execResult({ command: 'semgrep', stdout: 'Scanning...' }));
    const result = await callTool('bughunter.static.scan', {});
    expect(result.error?.code).toBe('COMMAND_FAILED');
  });
});

describe('bughunter.sast.report', () => {
  it('parses Semgrep JSON into structured findings', async () => {
    const result = await callTool('bughunter.sast.report', { semgrepJson: SEMGREP_JSON });
    expect(result.ok).toBe(true);
    const data = result.data as {
      count: number;
      bySeverity: Record<string, number>;
      findings: Array<{
        rule: string;
        file: string;
        startLine: number;
        severity: string;
        cwe: string[];
        owasp: string[];
      }>;
    };
    expect(data.count).toBe(2);
    expect(data.bySeverity.high).toBe(1);
    expect(data.findings[0].rule).toBe('python.lang.security.audit.eval-detected');
    expect(data.findings[0].startLine).toBe(42);
    expect(data.findings[0].severity).toBe('high');
    expect(data.findings[0].cwe).toContain('CWE-95');
    expect(data.findings[0].owasp).toContain('A1: Injection');
  });

  it('applies a severity filter', async () => {
    const result = await callTool('bughunter.sast.report', {
      semgrepJson: SEMGREP_JSON,
      severityFilter: ['high'],
    });
    expect((result.data as { count: number }).count).toBe(1);
  });

  it('requires semgrepJson or jsonPath', async () => {
    const result = await callTool('bughunter.sast.report', {});
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });

  it('rejects malformed JSON with a structured error', async () => {
    const result = await callTool('bughunter.sast.report', { semgrepJson: '{not json' });
    expect(result.error?.code).toBe('COMMAND_FAILED');
  });

  it('blocks path traversal in jsonPath', async () => {
    const result = await callTool('bughunter.sast.report', { jsonPath: '../../etc/passwd' });
    expect(result.error?.code).toBe('FORBIDDEN');
  });

  it('parseSemgrepReport tolerates missing optional fields', () => {
    const findings = parseSemgrepReport(JSON.stringify({ results: [{ check_id: 'x' }] }));
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe('info');
    expect(findings[0].startLine).toBe(0);
  });
});

describe('bughunter.deps.outdated', () => {
  it('merges npm outdated with npm audit results', async () => {
    runCommand
      .mockResolvedValueOnce(
        execResult({
          code: 1,
          stdout: JSON.stringify({
            lodash: { current: '4.17.20', wanted: '4.17.21', latest: '4.17.21', type: 'dependencies' },
            express: { current: '4.16.0', wanted: '4.21.2', latest: '5.1.0', isSemverMajor: true },
          }),
        }),
      )
      .mockResolvedValueOnce(
        execResult({
          code: 1,
          stdout: JSON.stringify({ vulnerabilities: { lodash: { severity: 'high' } } }),
        }),
      );

    const result = await callTool('bughunter.deps.outdated', {});
    expect(result.ok).toBe(true);
    const data = result.data as {
      outdatedCount: number;
      vulnerableCount: number;
      majorUpdates: number;
      packages: Array<{ name: string; vulnerable: boolean; vulnerabilitySeverity: string | null }>;
    };
    expect(data.outdatedCount).toBe(2);
    expect(data.vulnerableCount).toBe(1);
    expect(data.majorUpdates).toBe(1);
    expect(data.packages.find((p) => p.name === 'lodash')?.vulnerable).toBe(true);
    expect(data.packages.find((p) => p.name === 'express')?.vulnerable).toBe(false);
  });

  it('handles an up-to-date project', async () => {
    runCommand.mockResolvedValue(execResult({ stdout: '' }));
    const result = await callTool('bughunter.deps.outdated', {});
    expect((result.data as { outdatedCount: number }).outdatedCount).toBe(0);
  });

  it('propagates BINARY_NOT_FOUND when npm is absent', async () => {
    runCommand.mockRejectedValue(
      new AppError('BINARY_NOT_FOUND', 'npm missing', { hint: 'install Node.js/npm' }),
    );
    const result = await callTool('bughunter.deps.outdated', {});
    expect(result.error?.code).toBe('BINARY_NOT_FOUND');
  });
});

describe('bughunter.repro.generate', () => {
  it('generates steps and a curl PoC without executing anything', async () => {
    const result = await callTool('bughunter.repro.generate', {
      finding: {
        title: 'SQL injection in /search',
        severity: 'critical',
        cwe: 'CWE-89',
        file: 'src/search.ts',
        line: 12,
        endpoint: 'https://target.example/search',
        parameter: 'q',
      },
    });
    expect(result.ok).toBe(true);
    const data = result.data as {
      steps: string[];
      poc: { curl: string; script: string };
      warnings: string[];
    };
    expect(data.steps.length).toBeGreaterThanOrEqual(5);
    expect(data.poc.curl).toContain('curl');
    expect(data.poc.curl).toContain('target.example/search');
    expect(data.poc.script).toContain('#!/usr/bin/env bash');
    expect(data.warnings.join(' ')).toContain('never executed');
  });

  it('can omit the shell script', async () => {
    const result = await callTool('bughunter.repro.generate', {
      finding: { title: 'xss', severity: 'low' },
      includeScript: false,
    });
    expect((result.data as { poc: Record<string, string> }).poc.script).toBeUndefined();
  });

  it('validates the finding payload', async () => {
    const result = await callTool('bughunter.repro.generate', { finding: {} });
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });
});

describe('bughunter.triage', () => {
  it('classifies a hard-coded credential as a true positive', async () => {
    const result = await callTool('bughunter.triage', {
      findings: [
        {
          title: 'Hardcoded password in src/config.js',
          severity: 'critical',
          evidence: 'password: "hunter2" in production config',
          endpoint: 'https://target.example/login',
          confidence: 'high',
        },
      ],
    });
    expect(result.ok).toBe(true);
    const data = result.data as {
      counts: Record<string, number>;
      results: Array<{ verdict: string; confidence: number; reasons: string[] }>;
    };
    expect(data.results[0].verdict).toBe('true-positive');
    expect(data.results[0].confidence).toBeGreaterThanOrEqual(50);
    expect(data.counts['true-positive']).toBe(1);
  });

  it('classifies test fixture noise as a false positive', async () => {
    const result = await callTool('bughunter.triage', {
      findings: [
        {
          title: 'Possible issue in test fixture',
          file: 'tests/fixtures/mock_sample.test.ts',
          severity: 'low',
          confidence: 'low',
        },
      ],
    });
    const data = result.data as { results: Array<{ verdict: string }> };
    expect(data.results[0].verdict).toBe('false-positive');
  });

  it('sends ambiguous findings to needs-review', () => {
    const outcome = triageFinding({ title: 'Unusual string concatenation', severity: 'medium' }, 0);
    expect(outcome.verdict).toBe('needs-review');
    expect(outcome.reasons.length).toBeGreaterThan(0);
  });

  it('rejects an empty findings list', async () => {
    const result = await callTool('bughunter.triage', { findings: [] });
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });

  it('sorts the action queue by score', async () => {
    const result = await callTool('bughunter.triage', {
      findings: [
        { title: 'eval() on user input', severity: 'critical' },
        { title: 'info disclosure in docs', severity: 'info' },
      ],
    });
    const data = result.data as { actionQueue: Array<{ title: string }>; results: Array<{ score: number }> };
    expect(data.actionQueue[0].title).toContain('eval()');
    expect(data.results[0].score).toBeGreaterThanOrEqual(data.results[1].score);
  });
});
