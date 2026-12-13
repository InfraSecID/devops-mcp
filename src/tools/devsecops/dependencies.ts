/**
 * devsecops.scan.dependencies — run a dependency audit (npm audit,
 * pip-audit or trivy fs) and normalise the output into CVE findings.
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { runCommand } from '../../lib/exec.js';
import { resolveInsideRoot } from '../../lib/guard.js';
import { scanStore } from '../../lib/store.js';

export interface DependencyFinding {
  package: string;
  severity: 'critical' | 'high' | 'moderate' | 'medium' | 'low' | 'info';
  title: string;
  url?: string;
  cwe?: string;
  installedVersion?: string;
  patchedIn?: string;
}

interface NpmAuditReport {
  metadata?: { vulnerabilities?: Record<string, number> };
  vulnerabilities?: Record<
    string,
    {
      severity?: string;
      via?: Array<string | { title?: string; url?: string; cwe?: string[] }>;
      range?: string;
      fixAvailable?: boolean | { version?: string };
    }
  >;
}

function fromNpmAudit(report: NpmAuditReport): DependencyFinding[] {
  const out: DependencyFinding[] = [];
  for (const [pkg, entry] of Object.entries(report.vulnerabilities ?? {})) {
    const advisories = Array.isArray(entry.via) ? entry.via : [];
    const details = advisories.filter(
      (via): via is { title?: string; url?: string; cwe?: string[] } => typeof via === 'object',
    );
    const title = details[0]?.title ?? 'Known vulnerability';
    out.push({
      package: pkg,
      severity: (entry.severity as DependencyFinding['severity']) ?? 'medium',
      title,
      ...(details[0]?.url ? { url: details[0].url } : {}),
      ...(details[0]?.cwe?.[0] ? { cwe: details[0].cwe[0] } : {}),
      ...(entry.range ? { installedVersion: entry.range } : {}),
      ...(typeof entry.fixAvailable === 'object' && entry.fixAvailable?.version
        ? { patchedIn: entry.fixAvailable.version }
        : {}),
    });
  }
  return out;
}

function fromTrivy(report: {
  Results?: Array<{ Vulnerabilities?: Array<Record<string, unknown>> }>;
}): DependencyFinding[] {
  const out: DependencyFinding[] = [];
  for (const result of report.Results ?? []) {
    for (const vuln of result.Vulnerabilities ?? []) {
      const id = typeof vuln.VulnerabilityID === 'string' ? vuln.VulnerabilityID : '';
      const title = typeof vuln.Title === 'string' && vuln.Title ? vuln.Title : id;
      out.push({
        package: String(vuln.PkgName ?? 'unknown'),
        severity: String(vuln.Severity ?? 'medium').toLowerCase() as DependencyFinding['severity'],
        title: id && title !== id ? `${id}: ${title}` : title || 'vulnerability',
        ...(typeof vuln.PrimaryURL === 'string' ? { url: vuln.PrimaryURL } : {}),
        ...(typeof vuln.InstalledVersion === 'string' ? { installedVersion: vuln.InstalledVersion } : {}),
        ...(typeof vuln.FixedVersion === 'string' && vuln.FixedVersion
          ? { patchedIn: vuln.FixedVersion }
          : {}),
      });
    }
  }
  return out;
}

const severityCount = (findings: DependencyFinding[], severity: string) =>
  findings.filter((f) => f.severity === severity).length;

export const scanDependencies = defineTool({
  name: 'devsecops.scan.dependencies',
  description: 'Audit project dependencies for known CVEs (npm audit / pip-audit / trivy fs). Read-only.',
  inputSchema: z.object({
    path: z.string().min(1).max(1024).default('.'),
    tool: z.enum(['npm-audit', 'pip-audit', 'trivy']).default('npm-audit'),
    production: z.boolean().default(true),
    requirementsFile: z.string().max(256).default('requirements.txt'),
  }),
  handler: async (input, ctx) => {
    const root = resolveInsideRoot(ctx.config.REPO_ROOT, input.path);

    if (input.tool === 'npm-audit') {
      const args = ['audit', '--json'];
      if (input.production) args.push('--omit=dev');
      const result = await runCommand('npm', args, { cwd: root });
      let report: NpmAuditReport;
      try {
        // npm audit exits non-zero when vulnerabilities exist — parse anyway.
        report = JSON.parse(result.stdout) as NpmAuditReport;
      } catch {
        return fail('devsecops.scan.dependencies', {
          code: 'COMMAND_FAILED',
          message: 'npm audit did not return JSON',
          hint: 'run "npm audit" manually inside the project to debug',
          details: { exitCode: result.code, stderr: result.stderr.slice(0, 1000) },
        });
      }
      const findings = fromNpmAudit(report);
      return ok('devsecops.scan.dependencies', summarise('npm-audit', findings, result.durationMs));
    }

    if (input.tool === 'pip-audit') {
      const result = await runCommand('pip-audit', ['-r', input.requirementsFile, '--format', 'json'], {
        cwd: root,
      });
      interface PipAuditReport {
        vulnerabilities?: Array<Record<string, unknown>>;
      }
      let payload: PipAuditReport;
      try {
        payload = JSON.parse(result.stdout) as PipAuditReport;
      } catch {
        return fail('devsecops.scan.dependencies', {
          code: 'COMMAND_FAILED',
          message: 'pip-audit did not return JSON',
          hint: 'verify requirements.txt exists and pip-audit is installed',
          details: { exitCode: result.code },
        });
      }
      const findings: DependencyFinding[] = (payload.vulnerabilities ?? []).map((vuln) => ({
        package: String(vuln.name ?? 'unknown'),
        severity: 'high',
        title: String(vuln.description ?? vuln.id ?? 'vulnerability'),
        ...(typeof vuln.id === 'string' ? { url: `https://pypi.org/pypi/${String(vuln.name ?? '')}` } : {}),
      }));
      return ok('devsecops.scan.dependencies', summarise('pip-audit', findings, result.durationMs));
    }

    const result = await runCommand('trivy', ['fs', '--format', 'json', '--severity', 'HIGH,CRITICAL', '.'], {
      cwd: root,
    });
    if (result.code !== 0 && !result.stdout.trim()) {
      return fail('devsecops.scan.dependencies', {
        code: 'COMMAND_FAILED',
        message: `trivy fs exited with code ${result.code}`,
        hint: 'run "trivy fs ." once to download the vulnerability database',
        details: { stderr: result.stderr.slice(0, 1000) },
      });
    }
    let report: { Results?: Array<{ Vulnerabilities?: Array<Record<string, unknown>> }> };
    try {
      report = JSON.parse(result.stdout) as {
        Results?: Array<{ Vulnerabilities?: Array<Record<string, unknown>> }>;
      };
    } catch {
      return fail('devsecops.scan.dependencies', {
        code: 'COMMAND_FAILED',
        message: 'trivy did not return JSON',
      });
    }
    const findings = fromTrivy(report);
    return ok('devsecops.scan.dependencies', summarise('trivy-fs', findings, result.durationMs));
  },
});

function summarise(tool: string, findings: DependencyFinding[], durationMs: number) {
  const record = scanStore.set('devsecops.scan.dependencies', {
    summary: `${findings.length} dependency finding(s)`,
    findings: findings.length,
    riskScore: Math.min(
      100,
      severityCount(findings, 'critical') * 30 + severityCount(findings, 'high') * 15 + findings.length * 2,
    ),
    payload: { findings },
  });
  return {
    tool,
    count: findings.length,
    bySeverity: {
      critical: severityCount(findings, 'critical'),
      high: severityCount(findings, 'high'),
      moderate: severityCount(findings, 'moderate') + severityCount(findings, 'medium'),
      low: severityCount(findings, 'low'),
    },
    findings,
    storedAs: record.tool,
    durationMs,
  };
}

export const dependencyTools = [scanDependencies];
