/**
 * Shared secret scanning logic (patterns + Shannon entropy) used by
 * `devsecops.scan.secrets` and available to the bughunter domain.
 */
import { redact } from './redact.js';

export interface SecretPattern {
  id: string;
  description: string;
  severity: 'critical' | 'high' | 'medium';
  regex: RegExp;
}

export const SECRET_PATTERNS: SecretPattern[] = [
  {
    id: 'aws-access-key-id',
    description: 'AWS access key id',
    severity: 'critical',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    id: 'aws-secret-access-key',
    description: 'AWS secret access key assignment',
    severity: 'critical',
    regex:
      /(?:aws_secret_access_key|aws_secret_key|secret_access_key)\s*[:=]\s*["']?[A-Za-z0-9/+=]{30,}["']?/g,
  },
  {
    id: 'github-token',
    description: 'GitHub personal/app token',
    severity: 'critical',
    regex: /\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}\b/g,
  },
  {
    id: 'slack-token',
    description: 'Slack API token',
    severity: 'high',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  },
  {
    id: 'jwt',
    description: 'JSON Web Token',
    severity: 'high',
    regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  },
  {
    id: 'private-key',
    description: 'PEM encoded private key',
    severity: 'critical',
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    id: 'generic-secret',
    description: 'Hard coded password/token/api key assignment',
    severity: 'high',
    regex:
      /(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)\s*[:=]\s*["']?[^\s"'`,;]{8,}["']?/gi,
  },
];

/** Shannon entropy (bits/char) of a string — used to spot random-looking secrets. */
export function shannonEntropy(input: string): number {
  if (input.length === 0) return 0;
  const freq = new Map<string, number>();
  for (const char of input) freq.set(char, (freq.get(char) ?? 0) + 1);
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / input.length;
    entropy -= p * Math.log2(p);
  }
  return Math.round(entropy * 1000) / 1000;
}

/** High-entropy base64-ish blobs (>= 32 chars, entropy >= 4.0) are treated as secrets. */
export function looksLikeHighEntropySecret(value: string): boolean {
  const cleaned = value.replace(/["']/g, '');
  if (cleaned.length < 32 || cleaned.length > 512) return false;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(cleaned)) return false;
  return shannonEntropy(cleaned) >= 4.0;
}

export interface SecretFinding {
  file: string;
  line: number;
  column: number;
  ruleId: string;
  description: string;
  severity: 'critical' | 'high' | 'medium';
  /** Redacted evidence — never the raw secret. */
  evidence: string;
  entropy?: number;
}

/** Scan a single line of text for secrets. */
export function scanLine(line: string, file: string, lineNo: number): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    const match = pattern.regex.exec(line);
    if (match) {
      findings.push({
        file,
        line: lineNo,
        column: match.index + 1,
        ruleId: pattern.id,
        description: pattern.description,
        severity: pattern.severity,
        evidence: redact(match[0]).slice(0, 200),
      });
    }
  }

  // Entropy sweep over quoted / assigned values.
  const candidates = line.matchAll(/["']([A-Za-z0-9+/=_-]{32,512})["']/g);
  for (const candidate of candidates) {
    const value = candidate[1];
    if (looksLikeHighEntropySecret(value)) {
      findings.push({
        file,
        line: lineNo,
        column: (candidate.index ?? 0) + 1,
        ruleId: 'high-entropy-value',
        description: 'High entropy string that may be a secret',
        severity: 'medium',
        evidence: redact(value).slice(0, 200),
        entropy: shannonEntropy(value),
      });
    }
  }

  return findings;
}
