/**
 * Security guards: write gate, target allowlist, path traversal protection.
 */
import path from 'node:path';
import { AppError } from './result.js';

/* -------------------------------------------------------------------------- */
/* Write / mutation gate                                                       */
/* -------------------------------------------------------------------------- */

export interface WriteGateInput {
  /** Defaults to true — tools are read-only unless explicitly opted out. */
  dryRun?: boolean;
  /** Explicit confirmation from the operator. */
  confirm?: boolean;
}

export interface WriteGateDecision {
  mode: 'dry-run' | 'execute';
  reason: string;
}

/**
 * Decide whether a mutating tool may really execute.
 *
 * Real execution requires ALL of:
 *   - `dryRun: false`
 *   - `confirm: true`
 *   - `ALLOW_WRITE=true` in the environment
 *
 * Anything less degrades to a safe dry-run (or throws FORBIDDEN when the
 * operator explicitly asked to execute without the env kill-switch).
 */
export function resolveWriteMode(input: WriteGateInput, allowWrite: boolean): WriteGateDecision {
  if (input.dryRun !== false) {
    return { mode: 'dry-run', reason: 'dryRun defaults to true; pass dryRun:false to request execution' };
  }
  if (input.confirm !== true) {
    return { mode: 'dry-run', reason: 'confirm:true is required for real execution; staying in dry-run' };
  }
  if (!allowWrite) {
    throw new AppError('FORBIDDEN', 'real execution requested but ALLOW_WRITE is not enabled', {
      hint: 'set ALLOW_WRITE=true in the server environment to permit mutating operations',
    });
  }
  return { mode: 'execute', reason: 'execution confirmed by operator' };
}

/* -------------------------------------------------------------------------- */
/* Outbound target allowlist                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Parse and validate a target URL against `TARGET_ALLOWLIST`.
 * Non-HTTP(S) schemes (file:, gopher:, ...) are always rejected.
 */
export function assertAllowlistedTarget(rawUrl: string, allowlist: string[]): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new AppError('VALIDATION_ERROR', `invalid target URL: ${rawUrl}`, {
      hint: 'provide an absolute http(s) URL, e.g. https://target.example/api',
    });
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('FORBIDDEN', `protocol "${url.protocol}" is not allowed`, {
      hint: 'only http(s) targets can be fuzzed',
    });
  }

  if (allowlist.length === 0) {
    throw new AppError('FORBIDDEN', 'TARGET_ALLOWLIST is empty — outbound fuzzing is disabled', {
      hint: 'set TARGET_ALLOWLIST=host1,host2 to permit fuzzing',
    });
  }

  const hostname = url.hostname.toLowerCase();
  const hostWithPort = url.host.toLowerCase();
  const allowed = allowlist.some((entry) => {
    const normalized = entry.toLowerCase();
    return normalized === hostname || normalized === hostWithPort || normalized === `${hostname}:${url.port}`;
  });

  if (!allowed) {
    throw new AppError('FORBIDDEN', `target host "${hostname}" is not in TARGET_ALLOWLIST`, {
      hint: `add "${hostname}" to TARGET_ALLOWLIST to permit this request`,
      details: { allowlist, hostname },
    });
  }

  return url;
}

/* -------------------------------------------------------------------------- */
/* Path traversal protection for `repo://` resources                           */
/* -------------------------------------------------------------------------- */

/**
 * Resolve `relativePath` inside `root`, rejecting any attempt to escape it
 * (`../`, absolute paths, NUL bytes, symlink-free prefix check after resolve).
 */
export function resolveSafePath(root: string, relativePath: string): string {
  if (relativePath.includes('\0')) {
    throw new AppError('FORBIDDEN', 'NUL byte in path is not allowed');
  }
  const normalizedRoot = path.resolve(root);
  // Strip a scheme prefix (`repo://...`) but never allow absolute paths.
  const cleaned = relativePath.replace(/^[a-z]+:\/\//i, '');
  if (path.isAbsolute(cleaned)) {
    throw new AppError('FORBIDDEN', `absolute path "${relativePath}" is not allowed`, {
      hint: `use a path relative to ${normalizedRoot}`,
      details: { root: normalizedRoot },
    });
  }
  const candidate = path.resolve(normalizedRoot, cleaned);
  const rel = path.relative(normalizedRoot, candidate);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new AppError('FORBIDDEN', `path traversal detected for "${relativePath}"`, {
      hint: `paths must stay inside ${normalizedRoot}`,
      details: { root: normalizedRoot },
    });
  }
  return candidate;
}

/**
 * Resolve a user supplied path (absolute or relative) and guarantee the
 * result stays inside `root`. The root itself is a valid result.
 */
export function resolveInsideRoot(root: string, target: string): string {
  if (target.includes('\0')) {
    throw new AppError('FORBIDDEN', 'NUL byte in path is not allowed');
  }
  const normalizedRoot = path.resolve(root);
  const candidate = path.resolve(normalizedRoot, target);
  const rel = path.relative(normalizedRoot, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new AppError('FORBIDDEN', `path "${target}" escapes the root directory`, {
      hint: `paths must stay inside ${normalizedRoot}`,
      details: { root: normalizedRoot },
    });
  }
  return candidate;
}
