/**
 * bughunter.sast.report — turn raw Semgrep JSON into structured findings
 * (file, line range, CWE, OWASP category, severity). Pure transformation.
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { promises as fs } from 'node:fs';
import { resolveInsideRoot } from '../../lib/guard.js';

export interface StructuredFinding {
  rule: string;
  file: string;
  startLine: number;
  endLine: number;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  message: string;
  cwe: string[];
  owasp: string[];
  confidence: string;
  url?: string;
}

const SEMGREP_SEVERITY: Record<string, StructuredFinding['severity']> = {
  error: 'high',
  warning: 'medium',
  info: 'info',
  critical: 'critical',
  low: 'low',
};

function extractMetadata(extra: Record<string, unknown>): { cwe: string[]; owasp: string[]; url?: string } {
  const metadata = (extra.metadata ?? {}) as {
    cwe?: string | string[];
    owasp?: string | string[];
    'owasp-top-ten'?: string | string[];
    references?: string[];
  };
  const toArray = (value: string | string[] | undefined): string[] =>
    value === undefined ? [] : Array.isArray(value) ? value : [value];
  const cwe = toArray(metadata.cwe).map((entry) => entry.trim());
  const owasp = [...toArray(metadata.owasp), ...toArray(metadata['owasp-top-ten'])].map((entry) =>
    entry.trim(),
  );
  const url = metadata.references?.[0];
  return { cwe, owasp, ...(url ? { url } : {}) };
}

/** Parse a Semgrep JSON report (string or already-parsed object). */
export function parseSemgrepReport(raw: string): StructuredFinding[] {
  const report = JSON.parse(raw) as { results?: Array<Record<string, unknown>> };
  const results = report.results ?? [];

  return results.map((result) => {
    const extra = (result.extra ?? {}) as Record<string, unknown>;
    const start = (result.start ?? {}) as { line?: number };
    const end = (result.end ?? {}) as { line?: number };
    const severityRaw = String(extra.severity ?? 'info').toLowerCase();
    const meta = extractMetadata(extra);
    return {
      rule: String(result.check_id ?? 'unknown-rule'),
      file: String(result.path ?? 'unknown'),
      startLine: start.line ?? 0,
      endLine: end.line ?? start.line ?? 0,
      severity: SEMGREP_SEVERITY[severityRaw] ?? 'info',
      message: String(extra.message ?? ''),
      ...meta,
      confidence: String(extra.confidence ?? 'unknown'),
    };
  });
}

export const sastReport = defineTool({
  name: 'bughunter.sast.report',
  description: 'Parse Semgrep JSON output into structured findings with file, lines, CWE and severity.',
  inputSchema: z.object({
    semgrepJson: z.string().min(2).max(5_000_000).optional(),
    jsonPath: z.string().max(1024).optional(),
    severityFilter: z
      .array(z.enum(['critical', 'high', 'medium', 'low', 'info']))
      .min(1)
      .max(5)
      .optional(),
  }),
  handler: async (input, ctx) => {
    let raw: string;
    if (input.semgrepJson) {
      raw = input.semgrepJson;
    } else if (input.jsonPath) {
      let target: string;
      try {
        target = resolveInsideRoot(ctx.config.REPO_ROOT, input.jsonPath);
      } catch (err) {
        return fail('bughunter.sast.report', {
          code: 'FORBIDDEN',
          message: err instanceof Error ? err.message : 'invalid jsonPath',
        });
      }
      try {
        raw = await fs.readFile(target, 'utf8');
      } catch {
        return fail('bughunter.sast.report', {
          code: 'NOT_FOUND',
          message: `file not found: ${input.jsonPath}`,
          hint: 'run bughunter.static.scan first and pass its JSON output',
        });
      }
    } else {
      return fail('bughunter.sast.report', {
        code: 'VALIDATION_ERROR',
        message: 'either semgrepJson or jsonPath must be provided',
        hint: 'paste the Semgrep JSON or point jsonPath at a saved report',
      });
    }

    let findings: StructuredFinding[];
    try {
      findings = parseSemgrepReport(raw);
    } catch (err) {
      return fail('bughunter.sast.report', {
        code: 'COMMAND_FAILED',
        message: `invalid Semgrep JSON: ${err instanceof Error ? err.message : String(err)}`,
        hint: 'the payload must be the JSON object produced by "semgrep scan --json"',
      });
    }

    const filtered = input.severityFilter
      ? findings.filter((finding) => input.severityFilter?.includes(finding.severity))
      : findings;

    const bySeverity = {
      critical: filtered.filter((f) => f.severity === 'critical').length,
      high: filtered.filter((f) => f.severity === 'high').length,
      medium: filtered.filter((f) => f.severity === 'medium').length,
      low: filtered.filter((f) => f.severity === 'low').length,
      info: filtered.filter((f) => f.severity === 'info').length,
    };

    return ok('bughunter.sast.report', {
      count: filtered.length,
      bySeverity,
      findings: filtered,
    });
  },
});

export const sastTools = [sastReport];
