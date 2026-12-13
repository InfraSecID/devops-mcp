import { describe, expect, it } from 'vitest';
import {
  assertAllowlistedTarget,
  resolveInsideRoot,
  resolveSafePath,
  resolveWriteMode,
} from '../../src/lib/guard.js';
import { AppError } from '../../src/lib/result.js';

describe('path traversal protection', () => {
  it('resolves normal paths inside the root', () => {
    expect(resolveSafePath('/srv/repo', 'src/index.ts')).toBe('/srv/repo/src/index.ts');
    expect(resolveSafePath('/srv/repo', 'a/b/c.txt')).toBe('/srv/repo/a/b/c.txt');
  });

  it('rejects ../ escapes', () => {
    expect(() => resolveSafePath('/srv/repo', '../../etc/passwd')).toThrow(AppError);
    try {
      resolveSafePath('/srv/repo', '../secrets.txt');
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as AppError).code).toBe('FORBIDDEN');
    }
  });

  it('rejects absolute paths that escape the root', () => {
    expect(() => resolveSafePath('/srv/repo', '/etc/shadow')).toThrow(/absolute path|traversal|escapes/i);
  });

  it('rejects NUL bytes', () => {
    expect(() => resolveSafePath('/srv/repo', 'a\0b')).toThrow(/NUL/);
  });

  it('resolveInsideRoot allows the root itself but not siblings', () => {
    expect(resolveInsideRoot('/srv/repo', '.')).toBe('/srv/repo');
    expect(resolveInsideRoot('/srv/repo', '/srv/repo/deep/file')).toBe('/srv/repo/deep/file');
    expect(() => resolveInsideRoot('/srv/repo', '../other')).toThrow(AppError);
  });
});

describe('target allowlist', () => {
  it('allows listed hosts', () => {
    const url = assertAllowlistedTarget('https://api.example.com/v1', ['api.example.com']);
    expect(url.hostname).toBe('api.example.com');
  });

  it('allows host:port entries', () => {
    expect(() => assertAllowlistedTarget('http://127.0.0.1:8080/x', ['127.0.0.1:8080'])).not.toThrow();
  });

  it('rejects unlisted hosts with FORBIDDEN', () => {
    try {
      assertAllowlistedTarget('http://evil.example.com', ['good.example.com']);
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as AppError).code).toBe('FORBIDDEN');
      expect((err as AppError).message).toContain('evil.example.com');
    }
  });

  it('denies everything when the allowlist is empty', () => {
    try {
      assertAllowlistedTarget('http://anything.example', []);
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as AppError).code).toBe('FORBIDDEN');
      expect((err as AppError).hint).toContain('TARGET_ALLOWLIST');
    }
  });

  it('rejects non-http schemes', () => {
    expect(() => assertAllowlistedTarget('file:///etc/passwd', ['example.com'])).toThrow(/protocol/);
  });

  it('rejects malformed URLs with VALIDATION_ERROR', () => {
    try {
      assertAllowlistedTarget('not a url', ['example.com']);
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as AppError).code).toBe('VALIDATION_ERROR');
    }
  });

  it('is case-insensitive for hosts', () => {
    expect(() => assertAllowlistedTarget('https://API.Example.COM/', ['api.example.com'])).not.toThrow();
  });
});

describe('write gate', () => {
  it('defaults to dry-run', () => {
    expect(resolveWriteMode({}, false)).toEqual({
      mode: 'dry-run',
      reason: expect.stringContaining('dryRun defaults to true'),
    });
  });

  it('stays in dry-run when confirm is missing', () => {
    expect(resolveWriteMode({ dryRun: false }, true).mode).toBe('dry-run');
    expect(resolveWriteMode({ dryRun: false, confirm: false }, true).reason).toContain('confirm:true');
  });

  it('executes only with dryRun:false + confirm:true + ALLOW_WRITE', () => {
    expect(resolveWriteMode({ dryRun: false, confirm: true }, true).mode).toBe('execute');
  });

  it('throws FORBIDDEN when ALLOW_WRITE is disabled', () => {
    try {
      resolveWriteMode({ dryRun: false, confirm: true }, false);
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as AppError).code).toBe('FORBIDDEN');
      expect((err as AppError).hint).toContain('ALLOW_WRITE');
    }
  });
});
