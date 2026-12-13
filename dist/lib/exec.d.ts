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
/** Well-known external binaries and how to install them. */
export declare const BINARY_HINTS: Record<string, string>;
export declare function runCommand(command: string, args?: string[], opts?: ExecOptions): Promise<ExecResult>;
/** Run a command and reject (structured error) when it exits non-zero. */
export declare function runCommandOk(command: string, args?: string[], opts?: ExecOptions): Promise<ExecResult>;
/** Check whether a binary exists on PATH without executing it. */
export declare function hasBinary(command: string): Promise<boolean>;
