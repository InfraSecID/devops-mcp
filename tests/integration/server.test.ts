/**
 * End-to-end integration tests.
 *
 * A real MCP client connects to the built server over stdio exactly like an
 * MCP host would, then exercises every tool, resource and prompt:
 *
 *  - tools/list  → all 22 tools registered with a valid JSON input schema
 *  - valid input → structured { ok, data?, error?, meta } envelope
 *  - invalid input → structured error (never a protocol crash)
 *  - path traversal on repo:// → rejected
 *  - fuzz outside TARGET_ALLOWLIST → rejected before any network activity
 *  - write tools without confirm → dry-run
 *  - missing external binary → structured BINARY_NOT_FOUND
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BIN = path.join(ROOT, 'tests/fixtures/bin');
const FIXTURE_REPO = path.join(ROOT, 'tests/fixtures/repo');
const DIST_ENTRY = path.join(ROOT, 'dist/index.js');

const ERROR_CODES = new Set([
  'VALIDATION_ERROR',
  'BINARY_NOT_FOUND',
  'COMMAND_FAILED',
  'TIMEOUT',
  'RATE_LIMITED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFIG_MISSING',
  'DRY_RUN',
  'UNSUPPORTED',
  'INTERNAL_ERROR',
]);

interface Envelope {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { code: string; message: string; hint?: string };
  meta: { tool: string; durationMs: number; dryRun?: boolean; ts: string };
}

function newestSourceMtime(): number {
  let newest = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else newest = Math.max(newest, statSync(full).mtimeMs);
    }
  };
  walk(path.join(ROOT, 'src'));
  return newest;
}

function buildIfStale(): void {
  const fresh = existsSync(DIST_ENTRY) && statSync(DIST_ENTRY).mtimeMs > newestSourceMtime();
  if (fresh) return;
  execFileSync(
    process.execPath,
    [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'],
    {
      cwd: ROOT,
      stdio: 'inherit',
    },
  );
}

function makeEnv(extra: Record<string, string> = {}, opts: { withShims?: boolean } = {}) {
  const withShims = opts.withShims !== false;
  const env: Record<string, string> = {
    ...process.env,
    REPO_ROOT: FIXTURE_REPO,
    RATE_LIMIT_PER_MINUTE: '500',
    LOG_LEVEL: 'error',
    HTTP_TIMEOUT_MS: '5000',
    ...extra,
  } as Record<string, string>;
  env.PATH = withShims ? `${BIN}:${process.env.PATH ?? ''}` : (process.env.PATH ?? '');
  delete env.ALLOW_WRITE;
  delete env.GITHUB_REPOSITORY;
  return env;
}

async function connect(env: Record<string, string>): Promise<Client> {
  const client = new Client({ name: 'devops-mcp-integration', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [DIST_ENTRY],
    env,
    stderr: 'pipe',
  });
  await client.connect(transport);
  return client;
}

function parseEnvelope(raw: unknown): Envelope {
  const parsed = tryParseEnvelope(rawText(raw));
  if (!parsed) throw new Error(`expected a JSON tool envelope, got: ${rawText(raw).slice(0, 300)}`);
  return parsed;
}

function rawText(raw: unknown): string {
  const content = (raw as { content?: Array<{ type: string; text?: string }> }).content;
  if (!Array.isArray(content) || content[0]?.type !== 'text') {
    throw new Error('expected a text content block');
  }
  return content[0].text ?? '';
}

/** Extract the text payload from a `resources/read` result (text or blob). */
function resourceText(result: { contents: Array<Record<string, unknown>> }): string {
  const first = result.contents[0];
  if (typeof first?.text === 'string') return first.text;
  if (typeof first?.blob === 'string') return Buffer.from(first.blob, 'base64').toString('utf8');
  throw new Error('resource returned no text/blob content');
}

function tryParseEnvelope(text: string): Envelope | null {
  try {
    const parsed = JSON.parse(text) as Envelope;
    if (typeof parsed.ok !== 'boolean' || !parsed.meta) return null;
    return parsed;
  } catch {
    return null;
  }
}

let client: Client;
let noBinaryClient: Client;
let server: http.Server;
let localPort = 0;

beforeAll(async () => {
  buildIfStale();

  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/boom') {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('internal server error');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, q: url.searchParams.get('q') ?? null }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  localPort = (server.address() as { port: number }).port;

  client = await connect(makeEnv({ TARGET_ALLOWLIST: '127.0.0.1' }));
  noBinaryClient = await connect(makeEnv({}, { withShims: false }));
}, 180_000);

afterAll(async () => {
  await client?.close();
  await noBinaryClient?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function makeValidInputs(): Record<string, Record<string, unknown>> {
  return {
    'devops.k8s.get_pods': { namespace: 'default' },
    'devops.k8s.describe': { name: 'api-abc' },
    'devops.k8s.logs': { pod: 'api-abc', tail: 20, since: '15m' },
    'devops.k8s.apply': { manifest: 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: demo\n' },
    'devops.k8s.rollout_status': { name: 'api' },
    'devops.docker.ps': { all: false, limit: 10 },
    'devops.docker.logs': { container: 'api', tail: 10 },
    'devops.ci.pipeline_status': { repo: 'acme/app', limit: 2 },
    'devops.deploy.trigger': { environment: 'staging', service: 'api', ref: 'main' },
    'devsecops.scan.secrets': { path: '.' },
    'devsecops.scan.dependencies': { path: '.', tool: 'npm-audit' },
    'devsecops.scan.container': { image: 'ghcr.io/acme/api:1.2.3' },
    'devsecops.scan.iac': { path: '.', tool: 'checkov' },
    'devsecops.sbom.generate': { path: '.', includeDev: true },
    'devsecops.policy.check': { path: '.', policyPath: '.' },
    'devsecops.report.summary': {},
    'bughunter.static.scan': { path: '.', rulesets: ['security'] },
    'bughunter.sast.report': {
      semgrepJson: JSON.stringify({
        results: [
          {
            check_id: 'demo.rule',
            path: 'src/x.py',
            start: { line: 3 },
            extra: { message: 'demo', severity: 'error', metadata: { cwe: ['CWE-79'] } },
          },
        ],
      }),
    },
    'bughunter.deps.outdated': { path: '.' },
    'bughunter.fuzz.http': { url: `http://127.0.0.1:${localPort}/x`, payloads: ['hello'] },
    'bughunter.repro.generate': { finding: { title: 'demo finding', severity: 'high', cwe: 'CWE-79' } },
    'bughunter.triage': { findings: [{ title: 'eval() on user input', severity: 'critical' }] },
  };
}

const INVALID_INPUTS: Record<string, Record<string, unknown>> = {
  'devops.k8s.get_pods': { namespace: 12345 },
  'devops.k8s.describe': { name: '--kubeconfig=/tmp/evil' },
  'devops.k8s.logs': { pod: 42 },
  'devops.k8s.apply': { manifest: 123 },
  'devops.k8s.rollout_status': { name: 'a/b' },
  'devops.docker.ps': { all: 'yes' },
  'devops.docker.logs': { container: '-f' },
  'devops.ci.pipeline_status': { limit: 9999 },
  'devops.deploy.trigger': { environment: 'production-evil' },
  'devsecops.scan.secrets': { maxFindings: 0 },
  'devsecops.scan.dependencies': { tool: 'jerry' },
  'devsecops.scan.container': { image: 'NOT AN IMAGE!' },
  'devsecops.scan.iac': { severityThreshold: 'severe' },
  'devsecops.sbom.generate': { format: 'spdx' },
  'devsecops.policy.check': { path: 42 },
  'devsecops.report.summary': { riskThreshold: 500 },
  'bughunter.static.scan': { rulesets: ['nope'] },
  'bughunter.sast.report': {},
  'bughunter.deps.outdated': { maxEntries: 0 },
  'bughunter.fuzz.http': { url: 'definitely-not-a-url' },
  'bughunter.repro.generate': { finding: {} },
  'bughunter.triage': { findings: [] },
};

describe('protocol surface', () => {
  it('lists every tool with a valid JSON input schema', async () => {
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(22);

    for (const tool of tools) {
      expect(tool.name).toMatch(/^(devops|devsecops|bughunter)\./);
      expect(tool.description?.length ?? 0).toBeGreaterThan(10);
      expect(tool.inputSchema).toBeTruthy();
      const schema = tool.inputSchema as { type?: string; properties?: Record<string, unknown> };
      expect(schema.type).toBe('object');
      expect(Object.keys(schema.properties ?? {}).length).toBeGreaterThan(0);
    }

    const names = tools.map((t) => t.name);
    expect(new Set(names).size).toBe(22);
    expect(names).toContain('devops.k8s.apply');
    expect(names).toContain('devsecops.scan.secrets');
    expect(names).toContain('bughunter.fuzz.http');
  });

  it('lists resources and resource templates', async () => {
    const resources = await client.listResources();
    expect(resources.resources.some((r) => r.uri === 'config://env')).toBe(true);

    const templates = await client.listResourceTemplates();
    const uris = templates.resourceTemplates.map((t) => t.uriTemplate);
    expect(uris.some((u) => u.startsWith('repo://'))).toBe(true);
    expect(uris.some((u) => u.startsWith('scan://latest/'))).toBe(true);
  });

  it('lists the three prompt templates', async () => {
    const { prompts } = await client.listPrompts();
    const names = prompts.map((p) => p.name);
    expect(names).toEqual(
      expect.arrayContaining(['devops.triage_incident', 'devsecops.review_pr', 'bughunter.triage_findings']),
    );
  });

  it('renders a prompt with arguments', async () => {
    const result = await client.getPrompt({
      name: 'devops.triage_incident',
      arguments: { logs: 'ERROR database connection refused', namespace: 'prod' },
    });
    expect(result.messages).toHaveLength(1);
    const text = (result.messages[0].content as { type: string; text: string }).text;
    expect(text).toContain('database connection refused');
    expect(text).toContain('prod');
  });
});

describe('every tool accepts valid input', () => {
  for (const name of Object.keys(makeValidInputs())) {
    it(`${name} returns a structured envelope`, async () => {
      const input = makeValidInputs()[name];
      const raw = await client.callTool({ name, arguments: input });
      const envelope = parseEnvelope(raw);

      expect(typeof envelope.ok).toBe('boolean');
      expect(envelope.meta.tool).toBe(name);
      expect(Number.isNaN(Date.parse(envelope.meta.ts))).toBe(false);
      expect(typeof envelope.meta.durationMs).toBe('number');

      if (envelope.ok) {
        expect(envelope.data).toBeDefined();
      } else {
        expect(ERROR_CODES.has(envelope.error?.code ?? '')).toBe(true);
        expect(envelope.error?.message.length ?? 0).toBeGreaterThan(0);
      }
    });
  }
});

describe('every tool rejects invalid input without crashing', () => {
  for (const [name, input] of Object.entries(INVALID_INPUTS)) {
    it(`${name} returns a structured validation error`, async () => {
      const raw = (await client.callTool({ name, arguments: input })) as {
        isError?: boolean;
        content?: Array<{ type: string; text?: string }>;
      };

      // Never a protocol crash: always a tool result with text content.
      expect(Array.isArray(raw.content)).toBe(true);
      const text = raw.content?.[0]?.text ?? '';

      const envelope = tryParseEnvelope(text);
      if (envelope) {
        // Input reached our handler → our structured envelope is returned.
        expect(envelope.ok).toBe(false);
        expect(envelope.meta.tool).toBe(name);
        expect(ERROR_CODES.has(envelope.error?.code ?? '')).toBe(true);
        expect(envelope.error?.code).toBe('VALIDATION_ERROR');
      } else {
        // Input was rejected by the MCP layer (schema registered for
        // tools/list) → still a structured, non-crashing error result.
        expect(raw.isError).toBe(true);
        expect(text).toMatch(/invalid|validation/i);
        expect(text).toContain(name);
      }
    });
  }

  it('returns our JSON envelope when the MCP layer passes the input', async () => {
    // All fields are optional, so the MCP schema accepts `{}`; our handler
    // still rejects it with the structured VALIDATION_ERROR envelope.
    const raw = (await client.callTool({ name: 'bughunter.sast.report', arguments: {} })) as {
      content?: Array<{ type: string; text?: string }>;
    };
    const envelope = parseEnvelope(raw);
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.code).toBe('VALIDATION_ERROR');
    expect(envelope.error?.hint).toBeTruthy();
  });
});

describe('security behaviour', () => {
  it('blocks path traversal on repo:// resources', async () => {
    await expect(client.readResource({ uri: 'repo://../../etc/passwd' })).rejects.toThrow(
      /traversal|escapes|FORBIDDEN|not allowed/i,
    );
    await expect(client.readResource({ uri: 'repo://../../../etc/shadow' })).rejects.toThrow();
  });

  it('blocks absolute paths on repo:// resources', async () => {
    await expect(client.readResource({ uri: 'repo:///etc/passwd' })).rejects.toThrow(
      /absolute|traversal|not allowed/i,
    );
  });

  it('reads a repository file with secrets redacted', async () => {
    const result = await client.readResource({ uri: 'repo://src/config.js' });
    const text = resourceText(result);
    expect(text).toContain('export const awsAccessKeyId');
    expect(text).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(text).not.toContain('SuperSecret123!');
  });

  it('exposes only non-secret configuration via config://env', async () => {
    const result = await client.readResource({ uri: 'config://env' });
    const parsed = JSON.parse(resourceText(result) || '{}') as {
      derived: Record<string, unknown>;
      note: string;
    };
    expect(parsed.derived.REPO_ROOT).toBeTruthy();
    expect(parsed.note).toContain('never exposed');
    expect(JSON.stringify(parsed)).not.toContain('DEPLOY_APPROVAL_TOKEN=');
  });

  it('rejects fuzzing of hosts outside TARGET_ALLOWLIST', async () => {
    const raw = (await client.callTool({
      name: 'bughunter.fuzz.http',
      arguments: { url: 'http://evil.example.com/api', payloads: ['x'] },
    })) as { isError?: boolean };
    const envelope = parseEnvelope(raw);
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.code).toBe('FORBIDDEN');
    expect(envelope.error?.hint).toContain('TARGET_ALLOWLIST');
  });

  it('allows fuzzing of allowlisted hosts', async () => {
    const raw = await client.callTool({
      name: 'bughunter.fuzz.http',
      arguments: { url: `http://127.0.0.1:${localPort}/x`, payloads: ['ping'], matchers: ['"ok":true'] },
    });
    const envelope = parseEnvelope(raw);
    expect(envelope.ok).toBe(true);
    expect((envelope.data as { sent: number }).sent).toBe(1);
    expect((envelope.data as { host: string }).host).toBe('127.0.0.1');
  });

  it('keeps write tools in dry-run without confirm', async () => {
    const raw = await client.callTool({
      name: 'devops.k8s.apply',
      arguments: { manifest: 'apiVersion: v1\nkind: Pod\n' },
    });
    const envelope = parseEnvelope(raw);
    expect(envelope.ok).toBe(true);
    expect(envelope.meta.dryRun).toBe(true);
    expect((envelope.data as { dryRun: boolean }).dryRun).toBe(true);
  });

  it('keeps deployments in dry-run without confirm', async () => {
    const raw = await client.callTool({
      name: 'devops.deploy.trigger',
      arguments: { environment: 'production', dryRun: true },
    });
    const envelope = parseEnvelope(raw);
    expect(envelope.ok).toBe(true);
    expect(envelope.meta.dryRun).toBe(true);
  });

  it('returns BINARY_NOT_FOUND when an external binary is missing', async () => {
    const raw = (await noBinaryClient.callTool({
      name: 'devops.k8s.get_pods',
      arguments: { namespace: 'default' },
    })) as { isError?: boolean };
    const envelope = parseEnvelope(raw);
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.code).toBe('BINARY_NOT_FOUND');
    expect(envelope.error?.hint).toContain('kubectl');
  });

  it('returns BINARY_NOT_FOUND for security scanners too', async () => {
    const raw = (await noBinaryClient.callTool({
      name: 'bughunter.static.scan',
      arguments: { path: '.' },
    })) as { isError?: boolean };
    const envelope = parseEnvelope(raw);
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.code).toBe('BINARY_NOT_FOUND');
    expect(envelope.error?.hint).toContain('semgrep');
  });
});

describe('cross-tool workflow', () => {
  it('scan → store → resource → summary', async () => {
    const scan = parseEnvelope(
      await client.callTool({ name: 'devsecops.scan.secrets', arguments: { path: '.' } }),
    );
    expect(scan.ok).toBe(true);

    const resource = await client.readResource({ uri: 'scan://latest/devsecops.scan.secrets' });
    const record = JSON.parse(resourceText(resource) || '{}') as { tool: string; findings: number };
    expect(record.tool).toBe('devsecops.scan.secrets');
    expect(record.findings).toBeGreaterThan(0);

    const summary = parseEnvelope(await client.callTool({ name: 'devsecops.report.summary', arguments: {} }));
    expect(summary.ok).toBe(true);
    expect((summary.data as { riskScore: number }).riskScore).toBeGreaterThan(0);
  });

  it('sast report feeds triage and repro generation', async () => {
    const semgrepJson = JSON.stringify({
      results: [
        {
          check_id: 'python.lang.security.audit.eval-detected',
          path: 'src/app.py',
          start: { line: 42 },
          end: { line: 42 },
          extra: {
            message: 'Detected eval() on user input',
            severity: 'error',
            confidence: 'high',
            metadata: { cwe: ['CWE-95'], 'owasp-top-ten': ['A1: Injection'] },
          },
        },
      ],
    });

    const report = parseEnvelope(
      await client.callTool({ name: 'bughunter.sast.report', arguments: { semgrepJson } }),
    );
    expect(report.ok).toBe(true);
    const findings = (report.data as { findings: Array<Record<string, unknown>> }).findings;
    expect(findings[0].cwe).toContain('CWE-95');

    const triage = parseEnvelope(
      await client.callTool({
        name: 'bughunter.triage',
        arguments: {
          findings: findings.map((f) => ({
            title: String(f.message),
            file: String(f.file),
            severity: String(f.severity),
            confidence: 'high',
          })),
        },
      }),
    );
    expect(triage.ok).toBe(true);
    expect((triage.data as { counts: Record<string, number> }).counts['true-positive']).toBe(1);

    const repro = parseEnvelope(
      await client.callTool({
        name: 'bughunter.repro.generate',
        arguments: { finding: { title: 'eval() injection', severity: 'critical', cwe: 'CWE-95' } },
      }),
    );
    expect(repro.ok).toBe(true);
    expect((repro.data as { poc: { curl: string } }).poc.curl).toContain('curl');
  });
});
