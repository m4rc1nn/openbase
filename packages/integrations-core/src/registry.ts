import { IntegrationType } from "@openbase/contracts";
import type { MarketplaceAdapter } from "./adapters/marketplace";
import type { CourierAdapter } from "./adapters/courier";
import type { InvoiceAdapter } from "./adapters/invoice";

export class IntegrationRegistry {
  private marketplaces = new Map<string, MarketplaceAdapter>();
  private couriers = new Map<string, CourierAdapter>();
  private invoices = new Map<string, InvoiceAdapter>();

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
    for (const adapter of this.marketplaces.values()) {
      adapter.destroy?.();
    }
    for (const adapter of this.couriers.values()) {
      adapter.destroy?.();
    }
    for (const adapter of this.invoices.values()) {
      adapter.destroy?.();
    }
    this.marketplaces.clear();
    this.couriers.clear();
    this.invoices.clear();
  }
}

export const defaultRegistry = new IntegrationRegistry();
