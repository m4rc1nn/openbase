export interface LockHandle {
  acquired: boolean;
  release(): Promise<void>;
}

interface LockEntry {
  readonly expiresAt: number;
  readonly token: symbol;
}

export class InMemoryRefreshLock {
  private locks = new Map<string, LockEntry>();

  async acquire(key: string, ttlMs = 10000): Promise<LockHandle> {
    const now = Date.now();
    const existing = this.locks.get(key);

    if (existing && existing.expiresAt > now) {
      return {
        acquired: false,
        release: async () => {},
      };
    }

    const token = Symbol(key);
    this.locks.set(key, { expiresAt: now + ttlMs, token });

    return {
      acquired: true,
      release: async () => {
        const current = this.locks.get(key);
        if (current?.token === token) {
          this.locks.delete(key);
        }
      },
    };
  }

  isLocked(key: string): boolean {
    const existing = this.locks.get(key);
    if (!existing) return false;
    if (existing.expiresAt <= Date.now()) {
      this.locks.delete(key);
      return false;
    }
    return true;
  }

  clear(): void {
    this.locks.clear();
  }
}
