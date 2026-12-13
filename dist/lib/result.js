/**
 * Shared result envelope and error codes for every tool call.
 *
 * Every tool handler resolves to a `ToolResult` — never throws for expected
 * failures. Unexpected exceptions are converted to `INTERNAL_ERROR` by the
 * registry wrapper.
 */
export function ok(tool, data, extra = { durationMs: 0 }) {
    return {
        ok: true,
        data,
        meta: {
            tool,
            durationMs: extra.durationMs,
            ...(extra.dryRun === undefined ? {} : { dryRun: extra.dryRun }),
            ts: new Date().toISOString(),
        },
    };
}
export function fail(tool, error, extra = { durationMs: 0 }) {
    return {
        ok: false,
        error,
        meta: {
            tool,
            durationMs: extra.durationMs,
            ...(extra.dryRun === undefined ? {} : { dryRun: extra.dryRun }),
            ts: new Date().toISOString(),
        },
    };
}
/** Application error carrying a structured error code. */
export class AppError extends Error {
    code;
    hint;
    details;
    constructor(code, message, opts = {}) {
        super(message);
        this.name = 'AppError';
        this.code = code;
        if (opts.hint !== undefined)
            this.hint = opts.hint;
        if (opts.details !== undefined)
            this.details = opts.details;
    }
}
//# sourceMappingURL=result.js.map