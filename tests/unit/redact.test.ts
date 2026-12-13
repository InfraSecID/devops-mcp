import { describe, expect, it } from 'vitest';
import { maskSecret, redact, redactDeep } from '../../src/lib/redact.js';

describe('redaction', () => {
  it('masks AWS access key ids keeping the last 4 characters', () => {
    const out = redact('key=AKIAIOSFODNN7EXAMPLE');
    expect(out).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(out.endsWith('MPLE')).toBe(true);
  });

  it('masks GitHub tokens', () => {
    const token = 'ghp_abcdefghijklmnopqrstuvwxyz123456';
    const out = redact(`header: ${token}`);
    expect(out).not.toContain(token);
    expect(out.endsWith('3456')).toBe(true);
  });

  it('masks JWTs', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c';
    const out = redact(jwt);
    expect(out).not.toContain(jwt);
  });

  it('masks PEM private keys entirely', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----';
    expect(redact(pem)).not.toContain('MIIEvQIBADANBg');
  });

  it('masks generic password assignments', () => {
    const out = redact('db_password = "hunter2hunter2"');
    expect(out).not.toContain('hunter2hunter2');
    expect(out).toContain('ter2');
  });

  it('leaves ordinary text untouched', () => {
    const text = 'deployment/api successfully rolled out in 12s';
    expect(redact(text)).toBe(text);
  });

  it('masks short secrets with a minimum of 4 asterisks', () => {
    expect(maskSecret('abc')).toBe('****');
  });

  it('recursively redacts nested structures', () => {
    const input = {
      nested: { list: [{ token: 'ghp_abcdefghijklmnopqrstuvwxyz123456' }] },
      plain: 'ok',
    };
    const out = redactDeep(input);
    expect(JSON.stringify(out)).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz123456');
    expect(out.plain).toBe('ok');
  });
});
