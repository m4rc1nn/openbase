import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  CourierBindingMode,
  IntegrationType,
  LabelFormat,
} from "@openbase/contracts";
import { getCourierProviderDescriptor } from "../src/eligibility/descriptors";
import { IntegrationRegistry } from "../src/registry";
import type { MarketplaceAdapter } from "../src/adapters/marketplace";
import type { CourierAdapter } from "../src/adapters/courier";
import type { InvoiceAdapter } from "../src/adapters/invoice";
import type { IntegrationPlugin } from "../src/plugin/types";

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
    expect(registry.getMarketplace("allegro")).toBe(mockMarketplace);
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

  it("registers plugins, exposes manifests, auto-registers courier descriptors, and destroys once on clear", () => {
    const adapterDestroy = vi.fn();
    const pluginDestroy = vi.fn();
    const pluginCourier: CourierAdapter = {
      ...mockCourier,
      id: "DPD_TEST",
      name: "DPD Test",
      destroy: adapterDestroy,
    };
    const plugin: IntegrationPlugin = {
      manifest: {
        id: "DPD_TEST",
        displayName: "DPD Test",
        type: IntegrationType.COURIER,
        bindingMode: CourierBindingMode.INDEPENDENT,
        inheritsParentCredentials: false,
        maxActivePerParent: null,
        auth: { modes: ["manual"] },
        capabilities: {
          supportsLabelDownload: true,
          supportedLabelFormats: [LabelFormat.PDF],
          supportedCodCurrencies: ["PLN"],
        },
        fields: [],
      },
      validateCredentials: () => ({ valid: true, value: {} }),
      courierAdapter: pluginCourier,
      destroy: pluginDestroy,
    };

    registry.registerPlugin(plugin);

    expect(registry.getPlugin("dpd_test")).toBe(plugin);
    expect(registry.getCourier("DPD_TEST")).toBe(pluginCourier);
    expect(registry.listProviderManifests(IntegrationType.COURIER)).toEqual([
      plugin.manifest,
    ]);
    expect(getCourierProviderDescriptor("DPD_TEST")).toMatchObject({
      provider: "DPD_TEST",
      bindingMode: CourierBindingMode.INDEPENDENT,
      supportedCodCurrencies: ["PLN"],
    });
    expect(() => registry.registerPlugin(plugin)).toThrow(
      "Integration plugin 'DPD_TEST' is already registered.",
    );

    registry.clear();
    expect(pluginDestroy).toHaveBeenCalledTimes(1);
    expect(adapterDestroy).not.toHaveBeenCalled();
    expect(registry.getPlugin("DPD_TEST")).toBeUndefined();
    expect(registry.getCourier("DPD_TEST")).toBeUndefined();
  });
});
