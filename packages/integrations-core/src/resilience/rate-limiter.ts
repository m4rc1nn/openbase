export class RateLimiterDestroyedError extends Error {
  constructor(message = "RateLimiter was destroyed while request was queued.") {
    super(message);
    this.name = "RateLimiterDestroyedError";
  }
}

interface QueueEntry {
  readonly resolve: () => void;
  readonly reject: (err: Error) => void;
}

export class RateLimiter {
  private queue: QueueEntry[] = [];
  private currentTokens: number;
  private timer: NodeJS.Timeout | null = null;
  private destroyed = false;

  constructor(
    private readonly maxRequestsPerInterval: number,
    private readonly intervalMs: number,
    private readonly maxQueueSize: number = 1000,
  ) {
    if (maxRequestsPerInterval <= 0) {
      throw new Error("maxRequestsPerInterval must be greater than 0");
    }
    if (intervalMs <= 0) {
      throw new Error("intervalMs must be greater than 0");
    }

    this.currentTokens = maxRequestsPerInterval;
    this.timer = setInterval(() => this.refill(), this.intervalMs);
    if (this.timer.unref) {
      this.timer.unref();
    }
  }

  private refill(): void {
    this.currentTokens = this.maxRequestsPerInterval;
    while (this.queue.length > 0 && this.currentTokens > 0) {
      this.currentTokens--;
      const next = this.queue.shift();
      if (next) {
        next.resolve();
      }
    }
  }

  async acquire(): Promise<void> {
    if (this.destroyed) {
      throw new RateLimiterDestroyedError();
    }

    if (this.currentTokens > 0) {
      this.currentTokens--;
      return Promise.resolve();
    }

    if (this.queue.length >= this.maxQueueSize) {
      throw new Error(
        `RateLimiter queue capacity exceeded (${this.maxQueueSize} pending requests).`,
      );
    }

    return new Promise<void>((resolve, reject) => {
      this.queue.push({ resolve, reject });
    });
  }

  getAvailableTokens(): number {
    return this.currentTokens;
  }

  getQueueLength(): number {
    return this.queue.length;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const err = new RateLimiterDestroyedError();
    while (this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) {
        next.reject(err);
      }
    }
  }
}
