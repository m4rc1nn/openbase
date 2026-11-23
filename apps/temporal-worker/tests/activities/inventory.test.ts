import { describe, it, expect, vi } from "vitest";
import { pushInventoryStock } from "../../src/activities/inventory.js";
import type { ActivityContext } from "../../src/activities/context.js";
import { CredentialVault } from "@openbase/integrations-core";

describe("inventory activities", () => {
  const secretKey =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const vault = new CredentialVault(secretKey);

  it("skips stale inventory updates according to monotonic version guard", async () => {
    const mockDbUpdate = vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
    });

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            {
              id: "integration-1",
              status: "ACTIVE",
              provider: "ALLEGRO",
              encryptedCredentials: vault.encrypt({ token: "tok" }),
              config: {
                inventoryVersions: {
                  "SKU-ALREADY-V5": 5,
                },
              },
            },
          ]),
        }),
      }),
      update: mockDbUpdate,
    } as unknown as ActivityContext["db"];

    const mockSyncInventory = vi.fn().mockResolvedValue(undefined);
    const mockRegistry = {
      getMarketplace: vi.fn().mockReturnValue({
        syncInventory: mockSyncInventory,
      }),
    } as unknown as ActivityContext["registry"];

    const context: ActivityContext = {
      db: mockDb,
      vault,
      registry: mockRegistry,
    };

    const result = await pushInventoryStock(context, {
      integrationId: "integration-1",
      items: [
        { sku: "SKU-ALREADY-V5", stock: 10, version: 4 }, // Stale! (version 4 <= 5)
        { sku: "SKU-ALREADY-V5", stock: 12, version: 5 }, // Stale! (version 5 <= 5)
        { sku: "SKU-NEW", stock: 20, version: 1 }, // Valid! (version 1 > -1)
      ],
    });

    expect(result.skippedCount).toBe(2);
    expect(result.pushedCount).toBe(1);
    expect(mockSyncInventory).toHaveBeenCalledWith(expect.anything(), [
      { sku: "SKU-NEW", stock: 20 },
    ]);
    expect(mockDbUpdate).toHaveBeenCalled();
  });
});
