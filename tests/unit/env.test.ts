import { afterEach, describe, expect, it } from 'vitest';
import { ConfigError, ENV_WHITELIST, loadConfig, resetConfig } from '../../src/config/env.js';

afterEach(() => {
  resetConfig();
  delete process.env.ALLOW_WRITE;
  delete process.env.TARGET_ALLOWLIST;
  delete process.env.RATE_LIMIT_PER_MINUTE;
});

describe('environment configuration', () => {
  it('applies safe defaults', () => {
    const config = loadConfig({});
    expect(config.ALLOW_WRITE).toBe(false);
    expect(config.TARGET_ALLOWLIST).toEqual([]);
    expect(config.RATE_LIMIT_PER_MINUTE).toBe(10);
    expect(config.EXEC_TIMEOUT_MS).toBe(30_000);
    expect(config.HTTP_TIMEOUT_MS).toBe(30_000);
    expect(config.CI_PROVIDER).toBe('github');
    expect(config.LOG_LEVEL).toBe('info');
  });

  it('parses booleans and lists', () => {
    const config = loadConfig({
      ALLOW_WRITE: 'true',
      TARGET_ALLOWLIST: ' api.example.com, 127.0.0.1:8080 ,,API.EXAMPLE.COM ',
    });
    expect(config.ALLOW_WRITE).toBe(true);
    expect(config.TARGET_ALLOWLIST).toEqual(['api.example.com', '127.0.0.1:8080', 'api.example.com']);
  });

  it('rejects out-of-range integers with a structured error', () => {
    try {
      loadConfig({ RATE_LIMIT_PER_MINUTE: '999999' });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).issues[0]).toContain('between');
    }
  });

  it('rejects non-integer values', () => {
    expect(() => loadConfig({ EXEC_TIMEOUT_MS: 'abc' })).toThrow(ConfigError);
  });

  it('rejects an unknown CI provider', () => {
    expect(() => loadConfig({ CI_PROVIDER: 'jenkins' })).toThrow(ConfigError);
  });

  it('resolves REPO_ROOT to an absolute path', () => {
    expect(loadConfig({ REPO_ROOT: '.' }).REPO_ROOT.startsWith('/')).toBe(true);
  });

  it('whitelists only non-secret keys', () => {
    expect(ENV_WHITELIST).not.toContain('GITHUB_TOKEN');
    expect(ENV_WHITELIST).not.toContain('DEPLOY_APPROVAL_TOKEN');
    expect(ENV_WHITELIST).not.toContain('DEPLOY_WEBHOOK_URL');
    expect(ENV_WHITELIST).toContain('ALLOW_WRITE');
  });
});
