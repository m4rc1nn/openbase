import { describe, it, expect } from "vitest";
import {
  buildShipmentLabelObjectKey,
  InMemoryObjectStorage,
} from "../src/index";

describe("@openbase/storage", () => {
  it("stores, streams, and deletes objects in InMemoryObjectStorage", async () => {
    const storage = new InMemoryObjectStorage();
    const key = buildShipmentLabelObjectKey({
      accountId: "acc-1",
      orderId: "ord-1",
      shipmentId: "ship-1",
      labelFormat: "PDF",
    });

    expect(key).toBe("tenants/acc-1/shipments/ord-1/ship-1.pdf");

    const meta = await storage.putObject({
      key,
      body: Buffer.from("%PDF-1.4 test"),
      contentType: "application/pdf",
    });

    expect(meta.sizeBytes).toBe(13);
    expect(storage.has(key)).toBe(true);

    const fetched = await storage.getObjectStream(key);
    expect(fetched).toBeDefined();
    if (fetched) {
      const chunks: Buffer[] = [];
      for await (const chunk of fetched.stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      expect(Buffer.concat(chunks).toString("utf8")).toBe("%PDF-1.4 test");
    }

    await storage.deleteObject(key);
    expect(await storage.getObjectStream(key)).toBeUndefined();
  });

  it("sanitizes extensions and rejects empty identifiers", () => {
    expect(
      buildShipmentLabelObjectKey({
        accountId: "acc-1",
        orderId: "ord-1",
        shipmentId: "ship-1",
        labelFormat: "../../etc/passwd",
      }),
    ).toBe("tenants/acc-1/shipments/ord-1/ship-1.bin");

    expect(() =>
      buildShipmentLabelObjectKey({
        accountId: "../..",
        orderId: "ord-1",
        shipmentId: "ship-1",
        labelFormat: "PDF",
      }),
    ).toThrow("Invalid identifier");
  });
});
