import { describe, expect, it } from 'vitest';
import {
  looksLikeHighEntropySecret,
  scanLine,
  SECRET_PATTERNS,
  shannonEntropy,
} from '../../src/lib/secrets.js';

describe('secret patterns', () => {
  it('detects AWS access key ids', () => {
    const findings = scanLine("const key = 'AKIAIOSFODNN7EXAMPLE';", 'src/x.js', 1);
    const hit = findings.find((f) => f.ruleId === 'aws-access-key-id');
    expect(hit).toBeDefined();
    expect(hit?.severity).toBe('critical');
    expect(hit?.evidence).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(hit?.line).toBe(1);
  });

  it('detects JWTs', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c';
    const findings = scanLine(`token: ${jwt}`, 'cfg.ts', 3);
    expect(findings.some((f) => f.ruleId === 'jwt')).toBe(true);
  });

  it('detects GitHub tokens', () => {
    const findings = scanLine('const t = "ghp_abcdefghijklmnopqrstuvwxyz123456";', 'a.ts', 1);
    expect(findings.some((f) => f.ruleId === 'github-token')).toBe(true);
  });

  it('detects PEM private keys', () => {
    const findings = scanLine('-----BEGIN RSA PRIVATE KEY-----', 'id_rsa', 1);
    expect(findings.some((f) => f.ruleId === 'private-key')).toBe(true);
  });

  it('detects hardcoded passwords', () => {
    const findings = scanLine('password: "SuperSecret123!"', 'app.js', 12);
    expect(findings.some((f) => f.ruleId === 'generic-secret')).toBe(true);
  });

  it('does not flag ordinary code', () => {
    const findings = scanLine('const total = users.length + 1;', 'app.js', 10);
    expect(findings).toHaveLength(0);
  });

  it('has no duplicate rule ids', () => {
    const ids = SECRET_PATTERNS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('entropy helpers', () => {
  it('computes shannon entropy', () => {
    expect(shannonEntropy('aaaa')).toBe(0);
    expect(shannonEntropy('abcd')).toBe(2);
    expect(shannonEntropy('')).toBe(0);
  });

  it('flags high entropy blobs but not dictionary words', () => {
    expect(looksLikeHighEntropySecret('Xx9LpQ2Zr7Wn4Tf6Yb1Kd3Vc8Hs5Jg0R')).toBe(true);
    expect(looksLikeHighEntropySecret('correcthorsebatterystaple')).toBe(false);
    expect(looksLikeHighEntropySecret('short')).toBe(false);
    expect(looksLikeHighEntropySecret('has spaces and punctuation!')).toBe(false);
  });

  it('flags high-entropy quoted values in scanLine', () => {
    const findings = scanLine('const sessionKey = "Xx9LpQ2Zr7Wn4Tf6Yb1Kd3Vc8Hs5Jg0R";', 'app.js', 5);
    expect(findings.some((f) => f.ruleId === 'high-entropy-value')).toBe(true);
  });
});
