import type { OrderStatus, CreateOrderRequest } from "@openbase/contracts";
import {
  ClientPool,
  type MarketplaceAdapter,
  type FetchOrdersResult,
  type InventoryItemStock,
} from "@openbase/integrations-core";
import { AllegroClient } from "./client/index.js";
import {
  allegroCredentialsValidator,
  type AllegroCredentials,
} from "./schemas/index.js";
import {
  mapCheckoutFormToOrder,
  mapOrderStatusToAllegro,
} from "./mappers/index.js";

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
        `${credentials.baseUrl || "default"}:${credentials.accessToken}`,
    });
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
    const client = this.pool.get(validated);

    const offset = cursor ? parseInt(cursor, 10) : 0;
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
      offset + response.checkoutForms.length < response.totalCount
        ? (offset + limit).toString()
        : undefined;

    return { orders, nextCursor };
  }

  async updateOrderStatus(
    credentials: Record<string, unknown>,
    externalOrderId: string,
    status: OrderStatus,
  ): Promise<void> {
    const validated = allegroCredentialsValidator.parse(
      credentials,
      "Allegro credentials",
    );
    const client = this.pool.get(validated);
    const allegroStatus = mapOrderStatusToAllegro(status);
    await client.fulfillment.updateFulfillmentStatus(
      externalOrderId,
      allegroStatus,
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
    const client = this.pool.get(validated);

    for (const item of items) {
      await client.inventory.changeOfferQuantity(item.sku, item.stock);
    }
  }

  destroy(): void {
    this.pool.destroy();
  }
}
