import { describe, it, expect, vi } from "vitest";
import { ClientPool } from "../src/utils/client-pool";

describe("ClientPool LRU eviction", () => {
  it("evicts and destroys least recently used clients when maxSize is reached", () => {
    const destroyA = vi.fn();
    const destroyB = vi.fn();
    const destroyC = vi.fn();
    const destroyMap: Record<string, () => void> = {
      a: destroyA,
      b: destroyB,
      c: destroyC,
    };

    const pool = new ClientPool<
      { id: string; destroy: () => void },
      { id: string }
    >({
      maxSize: 2,
      getKey: (creds) => creds.id,
      create: (creds) => ({
        id: creds.id,
        destroy: destroyMap[creds.id] ?? vi.fn(),
      }),
    });

    pool.get({ id: "a" });
    pool.get({ id: "b" });
    // Access "a" so "b" becomes least recently used
    pool.get({ id: "a" });
    // Adding "c" should evict and destroy "b"
    pool.get({ id: "c" });

    expect(pool.size()).toBe(2);
    expect(pool.has({ id: "a" })).toBe(true);
    expect(pool.has({ id: "c" })).toBe(true);
    expect(pool.has({ id: "b" })).toBe(false);
    expect(destroyB).toHaveBeenCalledTimes(1);
    expect(destroyA).not.toHaveBeenCalled();

    pool.destroy();
    expect(destroyA).toHaveBeenCalledTimes(1);
    expect(destroyC).toHaveBeenCalledTimes(1);
  });
});
