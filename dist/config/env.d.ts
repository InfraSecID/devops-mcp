/**
 * Environment loading + validation.
 *
 * All runtime configuration is derived from environment variables and
 * validated with zod so that misconfiguration surfaces as a structured
 * `CONFIG_MISSING` / `VALIDATION_ERROR` instead of a crash.
 */
import { z } from 'zod';
export declare const envSchema: z.ZodObject<{
    ALLOW_WRITE: z.ZodPipe<z.ZodOptional<z.ZodString>, z.ZodTransform<boolean, string | undefined>>;
    TARGET_ALLOWLIST: z.ZodPipe<z.ZodOptional<z.ZodString>, z.ZodTransform<string[], string | undefined>>;
    RATE_LIMIT_PER_MINUTE: z.ZodPipe<z.ZodOptional<z.ZodString>, z.ZodTransform<number, string | undefined>>;
    EXEC_TIMEOUT_MS: z.ZodPipe<z.ZodOptional<z.ZodString>, z.ZodTransform<number, string | undefined>>;
    HTTP_TIMEOUT_MS: z.ZodPipe<z.ZodOptional<z.ZodString>, z.ZodTransform<number, string | undefined>>;
    REPO_ROOT: z.ZodPipe<z.ZodOptional<z.ZodString>, z.ZodTransform<string, string | undefined>>;
    LOG_LEVEL: z.ZodPipe<z.ZodOptional<z.ZodEnum<{
        debug: "debug";
        info: "info";
        warn: "warn";
        error: "error";
    }>>, z.ZodTransform<"debug" | "info" | "warn" | "error", "debug" | "info" | "warn" | "error" | undefined>>;
    CI_PROVIDER: z.ZodPipe<z.ZodOptional<z.ZodEnum<{
        github: "github";
        gitlab: "gitlab";
    }>>, z.ZodTransform<"github" | "gitlab", "github" | "gitlab" | undefined>>;
    GITHUB_TOKEN: z.ZodOptional<z.ZodString>;
    GITLAB_TOKEN: z.ZodOptional<z.ZodString>;
    GITLAB_PROJECT_ID: z.ZodOptional<z.ZodString>;
    DEPLOY_APPROVAL_TOKEN: z.ZodOptional<z.ZodString>;
    DEPLOY_WEBHOOK_URL: z.ZodOptional<z.ZodString>;
    GITHUB_REPOSITORY: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export type Config = z.infer<typeof envSchema>;
export declare class ConfigError extends Error {
    readonly issues: string[];
    constructor(message: string, issues: string[]);
}
/** Parse (and cache) configuration from an environment record. */
export declare function loadConfig(env?: NodeJS.ProcessEnv): Config;
/** Lazily loaded, cached configuration. */
export declare function getConfig(): Config;
/** Test helper — drops the cached configuration. */
export declare function resetConfig(): void;
/** Non-secret environment keys exposed by the `config://env` resource. */
export declare const ENV_WHITELIST: readonly ["ALLOW_WRITE", "TARGET_ALLOWLIST", "RATE_LIMIT_PER_MINUTE", "EXEC_TIMEOUT_MS", "HTTP_TIMEOUT_MS", "REPO_ROOT", "LOG_LEVEL", "CI_PROVIDER", "GITHUB_REPOSITORY", "GITLAB_PROJECT_ID", "NODE_ENV"];
