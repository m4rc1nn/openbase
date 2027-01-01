import type { CreateOrderRequest, OrderStatus } from "@openbase/contracts";
import {
  ClientPool,
  type FetchOffersResult,
  type FetchOrdersResult,
  type InventoryItemStock,
  type MarketplaceAdapter,
} from "@openbase/integrations-core";
import { ErliClient } from "./client/index";
import {
  mapCarrierToErliVendor,
  mapErliOrderToCreateOrderRequest,
  mapErliProductToMarketplaceOffer,
  mapOrderStatusToErli,
  mapOrderStatusToErliParcelStatus,
  vendorRequiresManualStatus,
} from "./mappers/index";
import {
  erliCredentialsValidator,
  inferErliCarrierFromMethodId,
  type ErliCredentials,
  type ErliOrderChangeItem,
  type ErliParcel,
  type ErliShopMe,
} from "./schemas/index";

const ORDERS_PAGE_LIMIT = 200;
const PRODUCTS_PAGE_LIMIT = 200;

export class ErliMarketplaceAdapter implements MarketplaceAdapter {
  readonly id = "ERLI";
  readonly name = "Erli Marketplace";

  private readonly pool: ClientPool<ErliClient, ErliCredentials>;

  constructor(options?: { fetcher?: typeof fetch }) {
    this.pool = new ClientPool<ErliClient, ErliCredentials>({
      create: (credentials) =>
        new ErliClient({
          apiKey: credentials.apiKey,
          baseUrl: credentials.baseUrl,
          fetcher: options?.fetcher,
        }),
      getKey: (credentials) =>
        `${credentials.baseUrl || "default"}:${credentials.integrationId ?? credentials.accountId ?? "default"}`,
    });
  }

  private getClient(validated: ErliCredentials): ErliClient {
    const client = this.pool.get(validated);
    client.base.setApiKey(validated.apiKey);
    return client;
  }

  async validateCredentials(
    credentials: Record<string, unknown>,
  ): Promise<boolean> {
    return erliCredentialsValidator.check(credentials);
  }

  async fetchOrders(
    credentials: Record<string, unknown>,
    since: Date,
    cursor?: string,
  ): Promise<FetchOrdersResult> {
    const validated = erliCredentialsValidator.parse(
      credentials,
      "Erli credentials",
    );
    const client = this.getClient(validated);

    const rawOrders = await client.orders.searchOrders({
      sinceIso: since.toISOString(),
      after: cursor,
      limit: ORDERS_PAGE_LIMIT,
    });

    const orders: CreateOrderRequest[] = rawOrders.map((order) =>
      mapErliOrderToCreateOrderRequest(validated, order),
    );

    const lastOrder = rawOrders[rawOrders.length - 1];
    const candidateCursor = lastOrder?.cursor ?? lastOrder?.updated;
    const nextCursor =
      rawOrders.length >= ORDERS_PAGE_LIMIT &&
      candidateCursor &&
      candidateCursor !== cursor
        ? candidateCursor
        : undefined;

    return { orders, nextCursor };
  }

  async fetchOrderById(
    credentials: Record<string, unknown>,
    externalOrderId: string,
  ): Promise<CreateOrderRequest> {
    const validated = erliCredentialsValidator.parse(
      credentials,
      "Erli credentials",
    );
    const client = this.getClient(validated);
    const order = await client.orders.getOrder(externalOrderId);
    return mapErliOrderToCreateOrderRequest(validated, order);
  }

  async getShopInfo(credentials: Record<string, unknown>): Promise<ErliShopMe> {
    const validated = erliCredentialsValidator.parse(
      credentials,
      "Erli credentials",
    );
    const client = this.getClient(validated);
    return client.shop.getMe();
  }

  async fetchOrderChanges(
    credentials: Record<string, unknown>,
    limit = 500,
  ): Promise<ErliOrderChangeItem[]> {
    const validated = erliCredentialsValidator.parse(
      credentials,
      "Erli credentials",
    );
    const client = this.getClient(validated);
    return client.orders.searchOrderChanges(limit);
  }

  async markOrderChangesRead(
    credentials: Record<string, unknown>,
    lastMessageId: string,
  ): Promise<void> {
    const validated = erliCredentialsValidator.parse(
      credentials,
      "Erli credentials",
    );
    const client = this.getClient(validated);
    await client.orders.markOrderChangesRead(lastMessageId);
  }

  async fetchOffers(
    credentials: Record<string, unknown>,
    cursor?: string,
  ): Promise<FetchOffersResult> {
    const validated = erliCredentialsValidator.parse(
      credentials,
      "Erli credentials",
    );
    const client = this.getClient(validated);

    const rawProducts = await client.products.searchProducts({
      after: cursor,
      limit: PRODUCTS_PAGE_LIMIT,
    });

    const offers = rawProducts.map(mapErliProductToMarketplaceOffer);
    const lastProduct = rawProducts[rawProducts.length - 1];
    const candidateCursor = lastProduct
      ? String(lastProduct.externalId)
      : undefined;
    const nextCursor =
      rawProducts.length >= PRODUCTS_PAGE_LIMIT &&
      candidateCursor &&
      candidateCursor !== cursor
        ? candidateCursor
        : undefined;

    return {
      offers,
      nextCursor,
    };
  }

  async updateOrderStatus(
    credentials: Record<string, unknown>,
    externalOrderId: string,
    status: OrderStatus,
    trackingNumber?: string,
    carrier?: string,
  ): Promise<void> {
    const validated = erliCredentialsValidator.parse(
      credentials,
      "Erli credentials",
    );
    const client = this.getClient(validated);

    const trimmedTracking = trackingNumber?.trim();
    if (trimmedTracking) {
      const vendor = mapCarrierToErliVendor(carrier);
      const needsManualStatus = vendorRequiresManualStatus(vendor);
      await client.fulfillment.attachTrackingIfMissing({
        orderId: externalOrderId,
        vendor,
        trackingNumber: trimmedTracking,
        ...(needsManualStatus
          ? { status: mapOrderStatusToErliParcelStatus(status) }
          : {}),
      });
    }

    const mapping = mapOrderStatusToErli(status);
    if (mapping.type === "UPDATE") {
      await client.fulfillment.updateOrderStatus(
        externalOrderId,
        mapping.status,
      );
    }
  }

  async syncInventory(
    credentials: Record<string, unknown>,
    items: InventoryItemStock[],
  ): Promise<void> {
    if (items.length === 0) {
      return;
    }
    const validated = erliCredentialsValidator.parse(
      credentials,
      "Erli credentials",
    );
    const client = this.getClient(validated);

    await client.products.batchUpdateStock(
      items.map((item) => ({
        externalId: item.externalOfferId ?? item.sku,
        stock: item.stock,
      })),
      {
        overrideFrozenStock: validated.overrideFrozenStock !== false,
      },
    );
  }

  async getExistingOrderShipments(
    credentials: Record<string, unknown>,
    externalOrderId: string,
  ): Promise<
    readonly {
      readonly shipmentId: string;
      readonly waybill: string;
      readonly carrierId: string;
      readonly nativeShipmentId: string | null;
      readonly createdAt?: string;
    }[]
  > {
    const validated = erliCredentialsValidator.parse(
      credentials,
      "Erli credentials",
    );
    const client = this.getClient(validated);
    const parcels: readonly ErliParcel[] = await client.shipping.searchParcels({
      field: "orderId",
      operator: "=",
      value: externalOrderId,
    });

    const active = parcels.filter(
      (p) =>
        typeof p.id === "number" &&
        p.status !== "canceled" &&
        p.status !== "error",
    );

    return active.map((parcel) => ({
      shipmentId: String(parcel.id),
      waybill: parcel.trackingNumber?.trim() || "PENDING",
      carrierId: inferErliCarrierFromMethodId(parcel.shipping.typeId),
      nativeShipmentId: String(parcel.id),
      createdAt: parcel.createdAt,
    }));
  }

  destroy(): void {
    this.pool.destroy();
  }
}
