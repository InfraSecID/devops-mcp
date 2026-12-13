import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/lib/result.js';
import { hasBinary, runCommand, runCommandOk, BINARY_HINTS } from '../../src/lib/exec.js';

describe('exec wrapper', () => {
  it('captures stdout and exit code', async () => {
    const result = await runCommand(process.execPath, ['-e', "process.stdout.write('hello')"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe('hello');
    expect(result.timedOut).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('returns a non-zero exit code without throwing', async () => {
    const result = await runCommand(process.execPath, ['-e', 'process.exit(3)']);
    expect(result.code).toBe(3);
  });

  it('runCommandOk throws a structured COMMAND_FAILED on non-zero exit', async () => {
    await expect(runCommandOk(process.execPath, ['-e', 'process.exit(2)'])).rejects.toMatchObject({
      code: 'COMMAND_FAILED',
    });
  });

  it('reports missing binaries as BINARY_NOT_FOUND with an install hint', async () => {
    try {
      await runCommand('definitely-not-a-real-binary-xyz', ['--version']);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('BINARY_NOT_FOUND');
      expect((err as AppError).hint).toBeTruthy();
    }
  });

  it('ships hints for well known security binaries', () => {
    for (const binary of ['kubectl', 'trivy', 'semgrep', 'checkov', 'gitleaks']) {
      expect(BINARY_HINTS[binary]).toBeTruthy();
    }
  });

  it('enforces a hard timeout', async () => {
    await expect(
      runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { timeoutMs: 250 }),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('never invokes a shell (argument is not executed)', async () => {
    const result = await runCommand('echo', ['; touch /tmp/devops-mcp-pwned']);
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe('; touch /tmp/devops-mcp-pwned');
  });

  it('redacts secrets from captured stderr', async () => {
    const result = await runCommand(process.execPath, [
      '-e',
      "process.stderr.write('api_key=abcd1234efgh5678ijkl')",
    ]);
    expect(result.stderr).not.toContain('abcd1234efgh5678ijkl');
    expect(result.stderr).toContain('ijkl');
  });

  it('hasBinary detects present and absent tools', async () => {
    expect(await hasBinary(process.execPath === 'node' ? 'node' : 'sh')).toBe(true);
    expect(await hasBinary('definitely-not-a-real-binary-xyz')).toBe(false);
  });
});
