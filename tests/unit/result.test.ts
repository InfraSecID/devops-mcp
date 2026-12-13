import { describe, expect, it } from 'vitest';
import { AppError, fail, ok } from '../../src/lib/result.js';

describe('result envelope', () => {
  it('builds a success envelope with metadata', () => {
    const result = ok('demo.tool', { hello: 'world' }, { durationMs: 5, dryRun: true });
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ hello: 'world' });
    expect(result.error).toBeUndefined();
    expect(result.meta.tool).toBe('demo.tool');
    expect(result.meta.durationMs).toBe(5);
    expect(result.meta.dryRun).toBe(true);
    expect(Number.isNaN(Date.parse(result.meta.ts))).toBe(false);
  });

  it('builds a failure envelope with a structured error', () => {
    const result = fail(
      'demo.tool',
      { code: 'NOT_FOUND', message: 'nope', hint: 'try again', details: { path: '/x' } },
      { durationMs: 2 },
    );
    expect(result.ok).toBe(false);
    expect(result.data).toBeUndefined();
    expect(result.error?.code).toBe('NOT_FOUND');
    expect(result.error?.hint).toBe('try again');
    expect(result.error?.details).toEqual({ path: '/x' });
    expect(result.meta.dryRun).toBeUndefined();
  });

  it('AppError carries code/hint/details', () => {
    const err = new AppError('BINARY_NOT_FOUND', 'missing', { hint: 'install x', details: { a: 1 } });
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('BINARY_NOT_FOUND');
    expect(err.hint).toBe('install x');
    expect(err.details).toEqual({ a: 1 });
  });
});
