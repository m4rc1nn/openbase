import type { CreateOrderRequest, OrderStatus } from "@openbase/contracts";

export interface InventoryItemStock {
  sku: string;
  stock: number;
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
}
