export interface LockHandle {
  acquired: boolean;
  release(): Promise<void>;
}

export class InMemoryRefreshLock {
  private locks = new Map<string, number>();

  async acquire(key: string, ttlMs = 10000): Promise<LockHandle> {
    const now = Date.now();
    const expiry = this.locks.get(key);

    if (expiry && expiry > now) {
      return {
        acquired: false,
        release: async () => {},
      };
    }

    this.locks.set(key, now + ttlMs);

    return {
      acquired: true,
      release: async () => {
        this.locks.delete(key);
      },
    };
  }

  isLocked(key: string): boolean {
    const expiry = this.locks.get(key);
    if (!expiry) return false;
    if (expiry <= Date.now()) {
      this.locks.delete(key);
      return false;
    }
    return true;
  }

  clear(): void {
    this.locks.clear();
  }
}
