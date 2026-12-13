/**
 * Safe child-process execution wrapper.
 *
 * - Never uses a shell (argv array only) → no command injection.
 * - Hard timeout with SIGKILL escalation.
 * - Missing binaries surface as structured `BINARY_NOT_FOUND` errors with an
 *   install hint so callers (and tests) can degrade gracefully.
 */
import { spawn } from 'node:child_process';
import { AppError } from './result.js';
import { redact } from './redact.js';
import { logger } from './logger.js';
import { getConfig } from '../config/env.js';

export interface ExecOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Max stdout bytes kept in memory (default 2 MiB). */
  maxBuffer?: number;
  /** Input written to stdin then closed. */
  input?: string;
}

export interface ExecResult {
  command: string;
  args: string[];
  stdout: string;
  stderr: string;
  code: number;
  timedOut: boolean;
  durationMs: number;
}

const DEFAULT_MAX_BUFFER = 2 * 1024 * 1024;

/** Well-known external binaries and how to install them. */
export const BINARY_HINTS: Record<string, string> = {
  kubectl: 'install kubectl (https://kubernetes.io/docs/tasks/tools/)',
  docker: 'install docker (https://docs.docker.com/get-docker/)',
  trivy: 'install trivy (https://trivy.dev/latest/getting-started/)',
  semgrep: 'install semgrep (https://semgrep.dev/docs/getting-started/)',
  checkov: 'pip install checkov',
  tfsec: 'install tfsec (https://tfsec.dev/)',
  conftest: 'install conftest (https://www.conftest.dev/)',
  gitleaks: 'install gitleaks (https://github.com/gitleaks/gitleaks)',
  npm: 'install Node.js/npm (https://nodejs.org/)',
  pip: 'install pip (https://pip.pypa.io/)',
  git: 'install git (https://git-scm.com/)',
};

export function runCommand(
  command: string,
  args: string[] = [],
  opts: ExecOptions = {},
): Promise<ExecResult> {
  const timeoutMs = opts.timeoutMs ?? getConfig().EXEC_TIMEOUT_MS;
  const maxBuffer = opts.maxBuffer ?? DEFAULT_MAX_BUFFER;
  const started = Date.now();

  logger.debug('exec.start', { command, args });

  return new Promise<ExecResult>((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, args, {
        cwd: opts.cwd ?? process.cwd(),
        env: opts.env ?? process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
      });
    } catch (err) {
      reject(
        new AppError('INTERNAL_ERROR', `failed to spawn ${command}: ${(err as Error).message}`, {
          hint: BINARY_HINTS[command],
        }),
      );
      return;
    }

    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let settled = false;

    const killTimer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes <= maxBuffer) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes <= maxBuffer) stderr += chunk.toString('utf8');
    });

    if (opts.input !== undefined) {
      child.stdin?.on('error', () => {
        /* EPIPE when the child exits early — ignore. */
      });
      child.stdin?.end(opts.input);
    } else {
      child.stdin?.end();
    }

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      if (err.code === 'ENOENT') {
        reject(
          new AppError('BINARY_NOT_FOUND', `required binary "${command}" was not found in PATH`, {
            hint: BINARY_HINTS[command] ?? `install "${command}" and ensure it is on PATH`,
          }),
        );
        return;
      }
      reject(new AppError('COMMAND_FAILED', `failed to run ${command}: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      const durationMs = Date.now() - started;
      logger.debug('exec.done', { command, code, durationMs, timedOut });
      if (timedOut) {
        reject(
          new AppError('TIMEOUT', `command "${command}" timed out after ${timeoutMs}ms`, {
            hint: 'increase EXEC_TIMEOUT_MS or narrow the command scope',
          }),
        );
        return;
      }
      resolve({
        command,
        args,
        stdout,
        stderr: redact(stderr),
        code: code ?? -1,
        timedOut,
        durationMs,
      });
    });
  });
}

/** Run a command and reject (structured error) when it exits non-zero. */
export async function runCommandOk(
  command: string,
  args: string[] = [],
  opts: ExecOptions = {},
): Promise<ExecResult> {
  const result = await runCommand(command, args, opts);
  if (result.code !== 0) {
    throw new AppError('COMMAND_FAILED', `${command} exited with code ${result.code}`, {
      hint: 'check the command output in error.details',
      details: { stderr: redact(result.stderr).slice(0, 4000), stdout: redact(result.stdout).slice(0, 4000) },
    });
  }
  return result;
}

/** Check whether a binary exists on PATH without executing it. */
export async function hasBinary(command: string): Promise<boolean> {
  try {
    const probe = process.platform === 'win32' ? 'where' : 'which';
    const result = await runCommand(probe, [command], { timeoutMs: 5_000 });
    return result.code === 0 && result.stdout.trim().length > 0;
  } catch {
    return false;
  }
}
