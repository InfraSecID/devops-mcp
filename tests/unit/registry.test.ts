import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  allTools,
  assertRegistryIntegrity,
  callTool,
  EXPECTED_TOOL_COUNT,
  getTool,
  toolNames,
} from '../../src/tools/index.js';
import { resetConfig } from '../../src/config/env.js';
import { resetRateLimiter } from '../../src/lib/tool.js';

beforeEach(() => {
  resetConfig();
  resetRateLimiter();
});

describe('tool registry', () => {
  it('registers every tool exactly once with a unique name', () => {
    assertRegistryIntegrity();
    const names = toolNames();
    expect(names).toHaveLength(EXPECTED_TOOL_COUNT);
    expect(new Set(names).size).toBe(EXPECTED_TOOL_COUNT);
  });

  it('exposes the three required domains', () => {
    const names = toolNames();
    expect(names.filter((n) => n.startsWith('devops.'))).toHaveLength(9);
    expect(names.filter((n) => n.startsWith('devsecops.'))).toHaveLength(7);
    expect(names.filter((n) => n.startsWith('bughunter.'))).toHaveLength(6);
  });

  it('every tool has a description and a zod object schema', () => {
    for (const tool of allTools) {
      expect(tool.description.length).toBeGreaterThan(10);
      expect(tool.inputSchema).toBeInstanceOf(z.ZodObject);
      expect(typeof tool.handler).toBe('function');
    }
  });

  it('getTool resolves known tools and returns undefined otherwise', () => {
    expect(getTool('devops.k8s.get_pods')?.name).toBe('devops.k8s.get_pods');
    expect(getTool('nope.nope')).toBeUndefined();
  });

  it('callTool surfaces unknown tool names as an exception', async () => {
    await expect(callTool('does.not.exist', {})).rejects.toThrow(/unknown tool/);
  });

  it('expected tool names are stable', () => {
    expect(toolNames()).toEqual(
      expect.arrayContaining([
        'devops.k8s.get_pods',
        'devops.k8s.describe',
        'devops.k8s.logs',
        'devops.k8s.apply',
        'devops.k8s.rollout_status',
        'devops.docker.ps',
        'devops.docker.logs',
        'devops.ci.pipeline_status',
        'devops.deploy.trigger',
        'devsecops.scan.secrets',
        'devsecops.scan.dependencies',
        'devsecops.scan.container',
        'devsecops.scan.iac',
        'devsecops.sbom.generate',
        'devsecops.policy.check',
        'devsecops.report.summary',
        'bughunter.static.scan',
        'bughunter.sast.report',
        'bughunter.deps.outdated',
        'bughunter.fuzz.http',
        'bughunter.repro.generate',
        'bughunter.triage',
      ]),
    );
  });
});
