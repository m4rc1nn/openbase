import type { OrderStatus, CreateOrderRequest } from "@openbase/contracts";
import {
  ClientPool,
  type MarketplaceAdapter,
  type FetchOffersResult,
  type FetchOrdersResult,
  type InventoryItemStock,
} from "@openbase/integrations-core";
import { AllegroClient } from "./client/index";
import {
  allegroCredentialsValidator,
  type AllegroCheckoutFormShipment,
  type AllegroCredentials,
  type AllegroOrderEventsResponse,
  type AllegroOrderEventStats,
} from "./schemas/index";
import {
  mapAllegroOfferToMarketplaceOffer,
  mapCheckoutFormToOrder,
  mapOrderStatusToAllegro,
} from "./mappers/index";

export class AllegroMarketplaceAdapter implements MarketplaceAdapter {
  readonly id = "ALLEGRO";
  readonly name = "Allegro Marketplace";

  private readonly pool: ClientPool<AllegroClient, AllegroCredentials>;

  constructor(options?: { fetcher?: typeof fetch }) {
    this.pool = new ClientPool<AllegroClient, AllegroCredentials>({
      create: (credentials) =>
        new AllegroClient({
          accessToken: credentials.accessToken,
          baseUrl: credentials.baseUrl,
          fetcher: options?.fetcher,
        }),
      getKey: (credentials) =>
        `${credentials.baseUrl || "default"}:${credentials.integrationId ?? credentials.accountId ?? "default"}`,
    });
  }

  private getClient(validated: AllegroCredentials): AllegroClient {
    const client = this.pool.get(validated);
    client.base.setAccessToken(validated.accessToken);
    return client;
  }

  async validateCredentials(
    credentials: Record<string, unknown>,
  ): Promise<boolean> {
    return allegroCredentialsValidator.check(credentials);
  }

  async fetchOrders(
    credentials: Record<string, unknown>,
    since: Date,
    cursor?: string,
  ): Promise<FetchOrdersResult> {
    const validated = allegroCredentialsValidator.parse(
      credentials,
      "Allegro credentials",
    );
    const client = this.getClient(validated);

    const parsedOffset = cursor ? Number.parseInt(cursor, 10) : 0;
    const offset =
      Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0;
    const limit = 100;

    const response = await client.orders.getCheckoutForms({
      boughtAtFrom: since.toISOString(),
      limit,
      offset,
    });

    const orders: CreateOrderRequest[] = response.checkoutForms.map((form) =>
      mapCheckoutFormToOrder(validated, form),
    );

    const nextCursor =
      response.checkoutForms.length > 0 &&
      offset + response.checkoutForms.length < response.totalCount
        ? (offset + limit).toString()
        : undefined;

    return { orders, nextCursor };
  }

  async fetchOrderById(
    credentials: Record<string, unknown>,
    externalOrderId: string,
  ): Promise<CreateOrderRequest> {
    const validated = allegroCredentialsValidator.parse(
      credentials,
      "Allegro credentials",
    );
    const client = this.getClient(validated);
    const form = await client.orders.getCheckoutForm(externalOrderId);
    return mapCheckoutFormToOrder(validated, form);
  }

  async fetchOrderEventStats(
    credentials: Record<string, unknown>,
  ): Promise<AllegroOrderEventStats> {
    const validated = allegroCredentialsValidator.parse(
      credentials,
      "Allegro credentials",
    );
    const client = this.getClient(validated);
    return client.orders.getOrderEventStats();
  }

  async fetchOrderEvents(
    credentials: Record<string, unknown>,
    params?: { from?: string; limit?: number; types?: readonly string[] },
  ): Promise<AllegroOrderEventsResponse> {
    const validated = allegroCredentialsValidator.parse(
      credentials,
      "Allegro credentials",
    );
    const client = this.getClient(validated);
    return client.orders.getOrderEvents(params);
  }

  async fetchOffers(
    credentials: Record<string, unknown>,
    cursor?: string,
  ): Promise<FetchOffersResult> {
    const validated = allegroCredentialsValidator.parse(
      credentials,
      "Allegro credentials",
    );
    const client = this.getClient(validated);

    const parsedOffset = cursor ? Number.parseInt(cursor, 10) : 0;
    const offset =
      Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0;
    // Allegro GET /sale/offers officially supports limit 1..1000 (offset + limit <= 10,000,000).
    const limit = 1000;

    const response = await client.offers.getOffers({
      limit,
      offset,
      publicationStatus: "ALL",
    });

    const offers = response.offers.map(mapAllegroOfferToMarketplaceOffer);
    const totalCount = response.totalCount;

    const reachedEnd =
      offers.length === 0 ||
      offers.length < limit ||
      (totalCount !== undefined && offset + offers.length >= totalCount);

    const nextCursor = reachedEnd ? undefined : String(offset + limit);

    return {
      offers,
      nextCursor,
      totalCount,
    };
  }

  async updateOrderStatus(
    credentials: Record<string, unknown>,
    externalOrderId: string,
    status: OrderStatus,
    trackingNumber?: string,
    carrier?: string,
  ): Promise<void> {
    const validated = allegroCredentialsValidator.parse(
      credentials,
      "Allegro credentials",
    );
    const client = this.getClient(validated);

    if (trackingNumber) {
      await client.fulfillment.attachTrackingIfMissing(
        externalOrderId,
        trackingNumber,
        carrier,
      );
    }

    const mapping = mapOrderStatusToAllegro(status);
    if (mapping.type === "SKIP") {
      return;
    }

    await client.fulfillment.updateFulfillmentStatus(
      externalOrderId,
      mapping.status,
    );
  }

  async syncInventory(
    credentials: Record<string, unknown>,
    items: InventoryItemStock[],
  ): Promise<void> {
    const validated = allegroCredentialsValidator.parse(
      credentials,
      "Allegro credentials",
    );
    const client = this.getClient(validated);

    for (const item of items) {
      await client.inventory.changeOfferQuantity(
        item.externalOfferId ?? item.sku,
        item.stock,
      );
    }
  }

  async getExistingOrderShipments(
    credentials: Record<string, unknown>,
    externalOrderId: string,
  ): Promise<readonly AllegroCheckoutFormShipment[]> {
    const validated = allegroCredentialsValidator.parse(
      credentials,
      "Allegro credentials",
    );
    const client = this.getClient(validated);
    return client.shipments.getOrderShipments(externalOrderId);
  }

  destroy(): void {
    this.pool.destroy();
  }
}
