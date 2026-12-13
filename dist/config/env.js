/**
 * Environment loading + validation.
 *
 * All runtime configuration is derived from environment variables and
 * validated with zod so that misconfiguration surfaces as a structured
 * `CONFIG_MISSING` / `VALIDATION_ERROR` instead of a crash.
 */
import { z } from 'zod';
import path from 'node:path';
const boolish = (defaultValue) => z
    .string()
    .optional()
    .transform((value) => {
    if (value === undefined || value.trim() === '')
        return defaultValue;
    return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
});
const intish = (defaultValue, min, max) => z
    .string()
    .optional()
    .transform((value, ctx) => {
    if (value === undefined || value.trim() === '')
        return defaultValue;
    const parsed = Number(value);
    if (!Number.isInteger(parsed)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `expected integer, got "${value}"` });
        return z.NEVER;
    }
    if (parsed < min || parsed > max) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `must be between ${min} and ${max}` });
        return z.NEVER;
    }
    return parsed;
});
export const envSchema = z.object({
    /** Global kill-switch for every write / mutating tool. */
    ALLOW_WRITE: boolish(false),
    /** Comma separated hosts that `bughunter.fuzz.http` may contact. */
    TARGET_ALLOWLIST: z
        .string()
        .optional()
        .transform((value) => (value ?? '')
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry.length > 0)),
    /** Requests per minute, per tool. */
    RATE_LIMIT_PER_MINUTE: intish(10, 1, 10_000),
    /** Default timeout for child processes (ms). */
    EXEC_TIMEOUT_MS: intish(30_000, 100, 600_000),
    /** Default timeout for outbound HTTP (ms). */
    HTTP_TIMEOUT_MS: intish(30_000, 100, 600_000),
    /** Root directory exposed by `repo://` resources. */
    REPO_ROOT: z
        .string()
        .optional()
        .transform((value) => path.resolve(value ?? process.cwd())),
    LOG_LEVEL: z
        .enum(['debug', 'info', 'warn', 'error'])
        .optional()
        .transform((v) => v ?? 'info'),
    /** CI provider used by `devops.ci.pipeline_status`. */
    CI_PROVIDER: z
        .enum(['github', 'gitlab'])
        .optional()
        .transform((v) => v ?? 'github'),
    /** Optional API tokens (never logged). */
    GITHUB_TOKEN: z.string().optional(),
    GITLAB_TOKEN: z.string().optional(),
    GITLAB_PROJECT_ID: z.string().optional(),
    /** Approval token required by `devops.deploy.trigger` for real deployments. */
    DEPLOY_APPROVAL_TOKEN: z.string().optional(),
    /** Webhook that receives real deployment requests (POST JSON). */
    DEPLOY_WEBHOOK_URL: z.string().optional(),
    /** Repository coordinates used by CI status tools. */
    GITHUB_REPOSITORY: z.string().optional(),
});
export class ConfigError extends Error {
    issues;
    constructor(message, issues) {
        super(message);
        this.issues = issues;
        this.name = 'ConfigError';
    }
}
let cached = null;
/** Parse (and cache) configuration from an environment record. */
export function loadConfig(env = process.env) {
    const parsed = envSchema.safeParse(env);
    if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
        throw new ConfigError('Invalid environment configuration', issues);
    }
    return parsed.data;
}
/** Lazily loaded, cached configuration. */
export function getConfig() {
    if (!cached)
        cached = loadConfig();
    return cached;
}
/** Test helper — drops the cached configuration. */
export function resetConfig() {
    cached = null;
}
/** Non-secret environment keys exposed by the `config://env` resource. */
export const ENV_WHITELIST = [
    'ALLOW_WRITE',
    'TARGET_ALLOWLIST',
    'RATE_LIMIT_PER_MINUTE',
    'EXEC_TIMEOUT_MS',
    'HTTP_TIMEOUT_MS',
    'REPO_ROOT',
    'LOG_LEVEL',
    'CI_PROVIDER',
    'GITHUB_REPOSITORY',
    'GITLAB_PROJECT_ID',
    'NODE_ENV',
];
//# sourceMappingURL=env.js.map