import type { CreateOrderRequest, OrderStatus } from "@openbase/contracts";

export interface InventoryItemStock {
  sku: string;
  stock: number;
  externalOfferId?: string;
}

export interface MarketplaceOffer {
  externalOfferId: string;
  externalSku: string | null;
  name: string;
  ean: string | null;
  priceGross: string;
  currency: string;
  vatRate: string | null;
  stock: number;
  publicationStatus: string;
  imageUrl?: string | null;
  metadata?: Record<string, unknown>;
}

export interface FetchOffersResult {
  offers: MarketplaceOffer[];
  nextCursor?: string;
  totalCount?: number;
}

export interface FetchOrdersResult {
  orders: CreateOrderRequest[];
  nextCursor?: string;
}

export interface MarketplaceAdapter {
  readonly id: string;
  readonly name: string;

  validateCredentials(credentials: Record<string, unknown>): Promise<boolean>;

  fetchOrders(
    credentials: Record<string, unknown>,
    since: Date,
    cursor?: string,
  ): Promise<FetchOrdersResult>;

  fetchOffers?(
    credentials: Record<string, unknown>,
    cursor?: string,
  ): Promise<FetchOffersResult>;

  updateOrderStatus(
    credentials: Record<string, unknown>,
    externalOrderId: string,
    status: OrderStatus,
    trackingNumber?: string,
    carrier?: string,
  ): Promise<void>;

  syncInventory(
    credentials: Record<string, unknown>,
    items: InventoryItemStock[],
  ): Promise<void>;

  destroy?(): void;
}
