export interface ClientWithDestroy {
  destroy?: () => void;
}

export interface ClientPoolOptions<
  TClient extends ClientWithDestroy,
  TCredentials = Record<string, unknown>,
> {
  create: (credentials: TCredentials) => TClient;
  getKey: (credentials: TCredentials) => string;
}

export class ClientPool<
  TClient extends ClientWithDestroy,
  TCredentials = Record<string, unknown>,
> {
  private readonly clients = new Map<string, TClient>();
  private readonly createFn: (credentials: TCredentials) => TClient;
  private readonly getKeyFn: (credentials: TCredentials) => string;

  constructor(options: ClientPoolOptions<TClient, TCredentials>) {
    this.createFn = options.create;
    this.getKeyFn = options.getKey;
  }

  get(credentials: TCredentials): TClient {
    const key = this.getKeyFn(credentials);
    const existing = this.clients.get(key);
    if (existing) {
      return existing;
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
