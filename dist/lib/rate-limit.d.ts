/**
 * Per-tool token bucket rate limiter.
 *
 * Default: 10 requests / minute / tool. Buckets refill continuously at
 * `limit / 60` tokens per second.
 */
export interface RateLimitOptions {
    /** Requests allowed per minute. */
    limitPerMinute: number;
    /** Clock injection point for tests. */
    now?: () => number;
}
export declare class RateLimiter {
    private readonly buckets;
    private readonly capacity;
    private readonly refillPerMs;
    private readonly now;
    constructor(opts: RateLimitOptions);
    /** Try to consume one token for `key`. Returns false when throttled. */
    tryConsume(key: string): boolean;
    /** Seconds until the next token becomes available for `key`. */
    retryAfterSeconds(key: string): number;
    reset(key?: string): void;
}
