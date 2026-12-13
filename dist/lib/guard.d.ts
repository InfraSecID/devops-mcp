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
export declare function resolveWriteMode(input: WriteGateInput, allowWrite: boolean): WriteGateDecision;
/**
 * Parse and validate a target URL against `TARGET_ALLOWLIST`.
 * Non-HTTP(S) schemes (file:, gopher:, ...) are always rejected.
 */
export declare function assertAllowlistedTarget(rawUrl: string, allowlist: string[]): URL;
/**
 * Resolve `relativePath` inside `root`, rejecting any attempt to escape it
 * (`../`, absolute paths, NUL bytes, symlink-free prefix check after resolve).
 */
export declare function resolveSafePath(root: string, relativePath: string): string;
/**
 * Resolve a user supplied path (absolute or relative) and guarantee the
 * result stays inside `root`. The root itself is a valid result.
 */
export declare function resolveInsideRoot(root: string, target: string): string;
