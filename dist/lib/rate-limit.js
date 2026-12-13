/**
 * Per-tool token bucket rate limiter.
 *
 * Default: 10 requests / minute / tool. Buckets refill continuously at
 * `limit / 60` tokens per second.
 */
export class RateLimiter {
    buckets = new Map();
    capacity;
    refillPerMs;
    now;
    constructor(opts) {
        if (!Number.isFinite(opts.limitPerMinute) || opts.limitPerMinute <= 0) {
            throw new Error('limitPerMinute must be a positive number');
        }
        this.capacity = opts.limitPerMinute;
        this.refillPerMs = opts.limitPerMinute / 60_000;
        this.now = opts.now ?? Date.now;
    }
    /** Try to consume one token for `key`. Returns false when throttled. */
    tryConsume(key) {
        const now = this.now();
        let bucket = this.buckets.get(key);
        if (!bucket) {
            bucket = { tokens: this.capacity, last: now };
            this.buckets.set(key, bucket);
        }
        else {
            const elapsed = Math.max(0, now - bucket.last);
            bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsed * this.refillPerMs);
            bucket.last = now;
        }
        if (bucket.tokens >= 1) {
            bucket.tokens -= 1;
            return true;
        }
        return false;
    }
    /** Seconds until the next token becomes available for `key`. */
    retryAfterSeconds(key) {
        const bucket = this.buckets.get(key);
        if (!bucket || bucket.tokens >= 1)
            return 0;
        return Math.ceil((1 - bucket.tokens) / this.refillPerMs / 1000);
    }
    reset(key) {
        if (key === undefined)
            this.buckets.clear();
        else
            this.buckets.delete(key);
    }
}
//# sourceMappingURL=rate-limit.js.map