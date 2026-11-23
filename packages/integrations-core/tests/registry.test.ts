import { describe, it, expect, beforeEach } from "vitest";
import { IntegrationType, LabelFormat } from "@openbase/contracts";
import { IntegrationRegistry } from "../src/registry.js";
import type { MarketplaceAdapter } from "../src/adapters/marketplace.js";
import type { CourierAdapter } from "../src/adapters/courier.js";
import type { InvoiceAdapter } from "../src/adapters/invoice.js";

describe("IntegrationRegistry", () => {
  let registry: IntegrationRegistry;

  beforeEach(() => {
    registry = new IntegrationRegistry();
  });

  const mockMarketplace: MarketplaceAdapter = {
    id: "ALLEGRO",
    name: "Allegro Marketplace",
    validateCredentials: async () => true,
    fetchOrders: async () => ({ orders: [] }),
    updateOrderStatus: async () => {},
    syncInventory: async () => {},
  };

  const mockCourier: CourierAdapter = {
    id: "INPOST",
    name: "InPost Paczkomaty / Kurier",
    supportedFormats: [LabelFormat.PDF, LabelFormat.ZPL],
    validateCredentials: async () => true,
    searchPickupPoints: async () => [],
    createShipment: async () => ({
      shipmentId: "ship_1",
      trackingNumber: "TRK123",
      labelFormat: LabelFormat.PDF,
      labelBufferBase64: "base64",
    }),
    cancelShipment: async () => {},
    getTrackingStatus: async () => ({
      trackingNumber: "TRK123",
      status: "delivered",
      timestamp: "2026-11-23T20:00:00.000Z",
      isDelivered: true,
    }),
  };

  const mockInvoice: InvoiceAdapter = {
    id: "FAKTUROWNIA",
    name: "Fakturownia Invoicing",
    validateCredentials: async () => true,
    createInvoice: async () => ({
      invoiceId: "inv_1",
      invoiceNumber: "FV/2026/11/001",
      pdfBufferBase64: "base64",
    }),
  };

  it("registers and retrieves marketplace, courier, and invoice adapters", () => {
    registry.registerMarketplace(mockMarketplace);
    registry.registerCourier(mockCourier);
    registry.registerInvoice(mockInvoice);

    expect(registry.getMarketplace("ALLEGRO")).toBe(mockMarketplace);
    expect(registry.getMarketplace("allegro")).toBe(mockMarketplace); // Case insensitive
    expect(registry.getCourier("INPOST")).toBe(mockCourier);
    expect(registry.getInvoice("FAKTUROWNIA")).toBe(mockInvoice);
  });

  it("prevents registering duplicate adapters", () => {
    registry.registerMarketplace(mockMarketplace);
    expect(() => registry.registerMarketplace(mockMarketplace)).toThrow(
      "Marketplace adapter 'ALLEGRO' is already registered.",
    );
  });

  it("lists registered provider IDs by category or all together", () => {
    registry.registerMarketplace(mockMarketplace);
    registry.registerCourier(mockCourier);
    registry.registerInvoice(mockInvoice);

    expect(registry.listRegisteredIds(IntegrationType.MARKETPLACE)).toEqual([
      "ALLEGRO",
    ]);
    expect(registry.listRegisteredIds(IntegrationType.COURIER)).toEqual([
      "INPOST",
    ]);
    expect(registry.listRegisteredIds(IntegrationType.INVOICE)).toEqual([
      "FAKTUROWNIA",
    ]);
    expect(registry.listRegisteredIds()).toEqual([
      "ALLEGRO",
      "INPOST",
      "FAKTUROWNIA",
    ]);
  });
});
