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

export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; last: number }>();
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly now: () => number;

  constructor(opts: RateLimitOptions) {
    if (!Number.isFinite(opts.limitPerMinute) || opts.limitPerMinute <= 0) {
      throw new Error('limitPerMinute must be a positive number');
    }
    this.capacity = opts.limitPerMinute;
    this.refillPerMs = opts.limitPerMinute / 60_000;
    this.now = opts.now ?? Date.now;
  }

  /** Try to consume one token for `key`. Returns false when throttled. */
  tryConsume(key: string): boolean {
    const now = this.now();
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: this.capacity, last: now };
      this.buckets.set(key, bucket);
    } else {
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
  retryAfterSeconds(key: string): number {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.tokens >= 1) return 0;
    return Math.ceil((1 - bucket.tokens) / this.refillPerMs / 1000);
  }

  reset(key?: string): void {
    if (key === undefined) this.buckets.clear();
    else this.buckets.delete(key);
  }
}
