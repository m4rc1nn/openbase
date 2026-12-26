import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  RateLimiter,
  RateLimiterDestroyedError,
} from "../src/resilience/rate-limiter";

describe("RateLimiter (Token Bucket Throttling)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("allows requests immediately when quota is available", async () => {
    const limiter = new RateLimiter(5, 1000);

    expect(limiter.getAvailableTokens()).toBe(5);

    await limiter.acquire();
    await limiter.acquire();

    expect(limiter.getAvailableTokens()).toBe(3);
    expect(limiter.getQueueLength()).toBe(0);

    limiter.destroy();
  });

  it("queues requests when quota is exhausted and resolves them on interval refill", async () => {
    const limiter = new RateLimiter(2, 500);

    await limiter.acquire();
    await limiter.acquire();
    expect(limiter.getAvailableTokens()).toBe(0);

    let thirdResolved = false;
    const thirdAcquire = limiter.acquire().then(() => {
      thirdResolved = true;
    });

    expect(limiter.getQueueLength()).toBe(1);
    expect(thirdResolved).toBe(false);

    vi.advanceTimersByTime(500);
    await thirdAcquire;

    expect(thirdResolved).toBe(true);
    expect(limiter.getQueueLength()).toBe(0);

    limiter.destroy();
  });

  it("rejects pending requests when destroyed", async () => {
    const limiter = new RateLimiter(1, 1000);
    await limiter.acquire();

    const pendingAcquire = limiter.acquire();

    expect(limiter.getQueueLength()).toBe(1);
    limiter.destroy();

    await expect(pendingAcquire).rejects.toBeInstanceOf(
      RateLimiterDestroyedError,
    );
    await expect(limiter.acquire()).rejects.toBeInstanceOf(
      RateLimiterDestroyedError,
    );
  });
});
