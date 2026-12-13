/**
 * Built-in self test (`node dist/index.js --selftest`).
 *
 * Runs offline assertions over the registry, the security guards and the
 * result envelope. Exits 0 only when every check passes — this is what the
 * CI `self-test-mcp` job gates on.
 */
import { z } from 'zod';
import { assertRegistryIntegrity, allTools, callTool, EXPECTED_TOOL_COUNT } from './tools/index.js';
import { RateLimiter } from './lib/rate-limit.js';
import { redact } from './lib/redact.js';
import { resolveSafePath, assertAllowlistedTarget, resolveWriteMode } from './lib/guard.js';
import { loadConfig } from './config/env.js';

export interface SelfTestCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface SelfTestReport {
  ok: boolean;
  checks: SelfTestCheck[];
  summary: { total: number; passed: number; failed: number; tools: number };
}

function check(name: string, fn: () => void): SelfTestCheck {
  try {
    fn();
    return { name, passed: true, detail: 'ok' };
  } catch (err) {
    return { name, passed: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

export async function runSelfTest(): Promise<SelfTestReport> {
  const checks: SelfTestCheck[] = [];

  checks.push(
    check('config.loads', () => {
      const config = loadConfig({ ...process.env });
      if (config.RATE_LIMIT_PER_MINUTE < 1) throw new Error('rate limit must be >= 1');
      if (!config.REPO_ROOT) throw new Error('REPO_ROOT must resolve');
    }),
  );

  checks.push(
    check('registry.integrity', () => {
      assertRegistryIntegrity();
    }),
  );

  checks.push(
    check(`registry.count=${EXPECTED_TOOL_COUNT}`, () => {
      if (allTools.length !== EXPECTED_TOOL_COUNT) {
        throw new Error(`expected ${EXPECTED_TOOL_COUNT}, got ${allTools.length}`);
      }
    }),
  );

  checks.push(
    check('schemas.areZodObjects', () => {
      for (const tool of allTools) {
        if (!(tool.inputSchema instanceof z.ZodObject)) {
          throw new Error(`${tool.name} inputSchema is not a ZodObject`);
        }
        const shape = tool.inputSchema.shape as Record<string, unknown>;
        if (Object.keys(shape).length === 0) throw new Error(`${tool.name} has an empty schema`);
      }
    }),
  );

  // Async checks -----------------------------------------------------------
  const invalid = await callTool('devops.k8s.get_pods', { namespace: 12345 });
  checks.push({
    name: 'tool.invalidInput.returnsStructuredError',
    passed:
      invalid.ok === false &&
      invalid.error?.code === 'VALIDATION_ERROR' &&
      typeof invalid.error.message === 'string' &&
      invalid.meta.tool === 'devops.k8s.get_pods',
    detail: invalid.ok ? 'expected ok:false' : `${invalid.error?.code}: ${invalid.error?.message}`,
  });

  const triage = await callTool('bughunter.triage', {
    findings: [{ title: 'hardcoded password in config.js', severity: 'high' }],
  });
  checks.push({
    name: 'tool.validInput.returnsEnvelope',
    passed:
      triage.ok === true &&
      triage.meta.tool === 'bughunter.triage' &&
      typeof triage.meta.ts === 'string' &&
      Array.isArray((triage.data as { results?: unknown[] }).results),
    detail: triage.ok ? 'ok' : `${triage.error?.code}: ${triage.error?.message}`,
  });

  // Synchronous guard checks ------------------------------------------------
  const limiter = new RateLimiter({ limitPerMinute: 3 });
  let consumed = 0;
  for (let i = 0; i < 5; i += 1) if (limiter.tryConsume('selftest')) consumed += 1;
  checks.push({
    name: 'rateLimit.tokenBucket',
    passed: consumed === 3 && limiter.tryConsume('selftest') === false,
    detail: `consumed ${consumed}/3 then throttled`,
  });

  const redacted = redact('token=abcd1234efgh5678ijkl');
  checks.push({
    name: 'redact.masksSecrets',
    passed: !redacted.includes('abcd1234efgh5678ijkl') && redacted.endsWith('ijkl'),
    detail: redacted,
  });

  let traversalBlocked = false;
  try {
    resolveSafePath('/tmp/repo', '../../etc/passwd');
  } catch (err) {
    traversalBlocked = (err as { code?: string }).code === 'FORBIDDEN';
  }
  checks.push({
    name: 'guard.blocksPathTraversal',
    passed: traversalBlocked,
    detail: traversalBlocked ? 'rejected with FORBIDDEN' : 'traversal was allowed',
  });

  let foreignHostBlocked = false;
  try {
    assertAllowlistedTarget('http://evil.example.com/x', ['good.example.com']);
  } catch (err) {
    foreignHostBlocked = (err as { code?: string }).code === 'FORBIDDEN';
  }
  checks.push({
    name: 'guard.enforcesTargetAllowlist',
    passed: foreignHostBlocked,
    detail: foreignHostBlocked ? 'rejected with FORBIDDEN' : 'foreign host allowed',
  });

  let emptyAllowlistBlocked = false;
  try {
    assertAllowlistedTarget('http://anything.example', []);
  } catch (err) {
    emptyAllowlistBlocked = (err as { code?: string }).code === 'FORBIDDEN';
  }
  checks.push({
    name: 'guard.denyByDefaultWithoutAllowlist',
    passed: emptyAllowlistBlocked,
    detail: emptyAllowlistBlocked ? 'rejected with FORBIDDEN' : 'allowed with empty allowlist',
  });

  checks.push({
    name: 'guard.writeGateDefaultsToDryRun',
    passed:
      resolveWriteMode({}, false).mode === 'dry-run' &&
      resolveWriteMode({ dryRun: false }, false).mode === 'dry-run' &&
      resolveWriteMode({ dryRun: false, confirm: true }, true).mode === 'execute',
    detail: 'dry-run unless dryRun:false + confirm:true + ALLOW_WRITE',
  });

  let productionBlocked = false;
  try {
    resolveWriteMode({ dryRun: false, confirm: true }, false);
  } catch (err) {
    productionBlocked = (err as { code?: string }).code === 'FORBIDDEN';
  }
  checks.push({
    name: 'guard.writeGateRequiresAllowWrite',
    passed: productionBlocked,
    detail: productionBlocked ? 'rejected with FORBIDDEN' : 'execution allowed without ALLOW_WRITE',
  });

  const failed = checks.filter((c) => !c.passed);
  return {
    ok: failed.length === 0,
    checks,
    summary: {
      total: checks.length,
      passed: checks.length - failed.length,
      failed: failed.length,
      tools: allTools.length,
    },
  };
}
