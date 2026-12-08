export class RateLimiter {
  private queue: Array<() => void> = [];
  private currentTokens: number;
  private timer: NodeJS.Timeout | null = null;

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
      const resolveNext = this.queue.shift();
      if (resolveNext) {
        resolveNext();
      }
    }
  }

  async acquire(): Promise<void> {
    if (this.currentTokens > 0) {
      this.currentTokens--;
      return Promise.resolve();
    }

    if (this.queue.length >= this.maxQueueSize) {
      throw new Error(
        `RateLimiter queue capacity exceeded (${this.maxQueueSize} pending requests).`,
      );
    }

    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }

  getAvailableTokens(): number {
    return this.currentTokens;
  }

  getQueueLength(): number {
    return this.queue.length;
  }

  destroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    while (this.queue.length > 0) {
      const resolveNext = this.queue.shift();
      if (resolveNext) {
        resolveNext();
      }
    }
  }
}
