import {
  CourierBindingMode,
  IntegrationType,
  type ProviderManifest,
} from "@openbase/contracts";
import type { MarketplaceAdapter } from "./adapters/marketplace";
import type { CourierAdapter } from "./adapters/courier";
import type { InvoiceAdapter } from "./adapters/invoice";
import { registerCourierProviderDescriptor } from "./eligibility/descriptors";
import type { IntegrationPlugin } from "./plugin/types";

export class IntegrationRegistry {
  private plugins = new Map<string, IntegrationPlugin>();
  private marketplaces = new Map<string, MarketplaceAdapter>();
  private couriers = new Map<string, CourierAdapter>();
  private invoices = new Map<string, InvoiceAdapter>();

  registerPlugin(plugin: IntegrationPlugin): void {
    const key = plugin.manifest.id.trim().toUpperCase();
    if (this.plugins.has(key)) {
      throw new Error(`Integration plugin '${key}' is already registered.`);
    }

    if (plugin.marketplaceAdapter) {
      this.registerMarketplace(plugin.marketplaceAdapter);
    }
    if (plugin.courierAdapter) {
      this.registerCourier(plugin.courierAdapter);
    }
    if (plugin.invoiceAdapter) {
      this.registerInvoice(plugin.invoiceAdapter);
    }

    if (plugin.manifest.type === IntegrationType.COURIER) {
      registerCourierProviderDescriptor({
        provider: key,
        bindingMode:
          plugin.manifest.bindingMode ?? CourierBindingMode.INDEPENDENT,
        requiredParentProvider:
          plugin.manifest.requiredParentProvider ?? undefined,
        inheritsParentCredentials:
          plugin.manifest.inheritsParentCredentials ?? false,
        maxActivePerParent: plugin.manifest.maxActivePerParent ?? null,
        supportedCodCurrencies:
          plugin.manifest.capabilities.supportedCodCurrencies,
        supportsDeliveryProposals:
          plugin.manifest.capabilities.supportsDeliveryProposals,
        supportsProtocolPdf: plugin.manifest.capabilities.supportsProtocolPdf,
        supportsPickupScheduling:
          plugin.manifest.capabilities.supportsPickupScheduling,
      });
    }

    this.plugins.set(key, plugin);
  }

  getPlugin(providerId: string): IntegrationPlugin | undefined {
    return this.plugins.get(providerId.trim().toUpperCase());
  }

  listPlugins(type?: IntegrationType): readonly IntegrationPlugin[] {
    const all = Array.from(this.plugins.values());
    if (!type) {
      return all;
    }
    return all.filter((plugin) => plugin.manifest.type === type);
  }

  listProviderManifests(type?: IntegrationType): readonly ProviderManifest[] {
    return this.listPlugins(type).map((plugin) => plugin.manifest);
  }

  registerMarketplace(adapter: MarketplaceAdapter): void {
    const key = adapter.id.toUpperCase();
    if (this.marketplaces.has(key)) {
      throw new Error(`Marketplace adapter '${key}' is already registered.`);
    }
    this.marketplaces.set(key, adapter);
  }

  registerCourier(adapter: CourierAdapter): void {
    const key = adapter.id.toUpperCase();
    if (this.couriers.has(key)) {
      throw new Error(`Courier adapter '${key}' is already registered.`);
    }
    this.couriers.set(key, adapter);
  }

  registerInvoice(adapter: InvoiceAdapter): void {
    const key = adapter.id.toUpperCase();
    if (this.invoices.has(key)) {
      throw new Error(`Invoice adapter '${key}' is already registered.`);
    }
    this.invoices.set(key, adapter);
  }

  getMarketplace(id: string): MarketplaceAdapter | undefined {
    return this.marketplaces.get(id.toUpperCase());
  }

  getCourier(id: string): CourierAdapter | undefined {
    return this.couriers.get(id.toUpperCase());
  }

  getInvoice(id: string): InvoiceAdapter | undefined {
    return this.invoices.get(id.toUpperCase());
  }

  listRegisteredIds(type?: IntegrationType): string[] {
    if (type === IntegrationType.MARKETPLACE) {
      return Array.from(this.marketplaces.keys());
    }
    if (type === IntegrationType.COURIER) {
      return Array.from(this.couriers.keys());
    }
    if (type === IntegrationType.INVOICE) {
      return Array.from(this.invoices.keys());
    }
    return [
      ...Array.from(this.marketplaces.keys()),
      ...Array.from(this.couriers.keys()),
      ...Array.from(this.invoices.keys()),
    ];
  }

  clear(): void {
    const destroyed = new Set<object>();
    for (const plugin of this.plugins.values()) {
      if (!destroyed.has(plugin)) {
        destroyed.add(plugin);
        plugin.destroy?.();
      }
      if (plugin.marketplaceAdapter) {
        destroyed.add(plugin.marketplaceAdapter);
      }
      if (plugin.courierAdapter) {
        destroyed.add(plugin.courierAdapter);
      }
      if (plugin.invoiceAdapter) {
        destroyed.add(plugin.invoiceAdapter);
      }
    }
    for (const adapter of this.marketplaces.values()) {
      if (!destroyed.has(adapter)) {
        destroyed.add(adapter);
        adapter.destroy?.();
      }
    }
    for (const adapter of this.couriers.values()) {
      if (!destroyed.has(adapter)) {
        destroyed.add(adapter);
        adapter.destroy?.();
      }
    }
    for (const adapter of this.invoices.values()) {
      if (!destroyed.has(adapter)) {
        destroyed.add(adapter);
        adapter.destroy?.();
      }
    }
    this.plugins.clear();
    this.marketplaces.clear();
    this.couriers.clear();
    this.invoices.clear();
  }
}

export const defaultRegistry = new IntegrationRegistry();
