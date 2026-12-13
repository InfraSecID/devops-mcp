import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../../src/lib/rate-limit.js';

describe('RateLimiter (token bucket)', () => {
  it('allows exactly `limitPerMinute` requests before throttling', () => {
    const limiter = new RateLimiter({ limitPerMinute: 10 });
    let allowed = 0;
    for (let i = 0; i < 15; i += 1) if (limiter.tryConsume('tool.a')) allowed += 1;
    expect(allowed).toBe(10);
    expect(limiter.tryConsume('tool.a')).toBe(false);
  });

  it('keeps buckets independent per key', () => {
    const limiter = new RateLimiter({ limitPerMinute: 2 });
    expect(limiter.tryConsume('a')).toBe(true);
    expect(limiter.tryConsume('a')).toBe(true);
    expect(limiter.tryConsume('a')).toBe(false);
    expect(limiter.tryConsume('b')).toBe(true);
  });

  it('refills over time', () => {
    let now = 0;
    const limiter = new RateLimiter({ limitPerMinute: 60, now: () => now });
    expect(limiter.tryConsume('x')).toBe(true);
    for (let i = 0; i < 59; i += 1) expect(limiter.tryConsume('x')).toBe(true);
    expect(limiter.tryConsume('x')).toBe(false);
    now += 1_000; // 60/min => 1 token per second
    expect(limiter.tryConsume('x')).toBe(true);
  });

  it('reports a positive retry-after when exhausted', () => {
    const limiter = new RateLimiter({ limitPerMinute: 1 });
    limiter.tryConsume('y');
    expect(limiter.retryAfterSeconds('y')).toBeGreaterThan(0);
    expect(limiter.retryAfterSeconds('unknown')).toBe(0);
  });

  it('rejects a non-positive limit', () => {
    expect(() => new RateLimiter({ limitPerMinute: 0 })).toThrow(/positive/);
  });

  it('reset clears state', () => {
    const limiter = new RateLimiter({ limitPerMinute: 1 });
    limiter.tryConsume('z');
    limiter.reset('z');
    expect(limiter.tryConsume('z')).toBe(true);
  });
});
