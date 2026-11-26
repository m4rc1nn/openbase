export interface ClientWithDestroy {
  destroy?: () => void;
}

export interface ClientPoolOptions<
  TClient extends ClientWithDestroy,
  TCredentials = Record<string, unknown>,
> {
  create: (credentials: TCredentials) => TClient;
  getKey: (credentials: TCredentials) => string;
  maxSize?: number;
}

const DEFAULT_MAX_SIZE = 128;

export class ClientPool<
  TClient extends ClientWithDestroy,
  TCredentials = Record<string, unknown>,
> {
  private readonly clients = new Map<string, TClient>();
  private readonly createFn: (credentials: TCredentials) => TClient;
  private readonly getKeyFn: (credentials: TCredentials) => string;
  private readonly maxSize: number;

  constructor(options: ClientPoolOptions<TClient, TCredentials>) {
    this.createFn = options.create;
    this.getKeyFn = options.getKey;
    const maxSize = options.maxSize ?? DEFAULT_MAX_SIZE;
    if (maxSize < 1) {
      throw new Error("ClientPool maxSize must be at least 1");
    }
    this.maxSize = maxSize;
  }

  get(credentials: TCredentials): TClient {
    const key = this.getKeyFn(credentials);
    const existing = this.clients.get(key);
    if (existing) {
      // Refresh LRU recency order
      this.clients.delete(key);
      this.clients.set(key, existing);
      return existing;
    }

    if (this.clients.size >= this.maxSize) {
      const oldestEntry = this.clients.entries().next().value;
      if (oldestEntry) {
        const [oldestKey, oldestClient] = oldestEntry;
        this.clients.delete(oldestKey);
        if (typeof oldestClient.destroy === "function") {
          oldestClient.destroy();
        }
      }
    }

    const created = this.createFn(credentials);
    this.clients.set(key, created);
    return created;
  }

  has(credentials: TCredentials): boolean {
    const key = this.getKeyFn(credentials);
    return this.clients.has(key);
  }

  size(): number {
    return this.clients.size;
  }

  clear(): void {
    for (const client of this.clients.values()) {
      if (typeof client.destroy === "function") {
        client.destroy();
      }
    }
    this.clients.clear();
  }

  destroy(): void {
    this.clear();
  }
}
